/**
 * Сервис обновлений: проверка наличия новой версии, скачивание установщика
 * и перезапуск приложения.
 *
 * Дескриптор новой версии — файл `version.json` с полями `version` и
 * `url`. Источников два, в порядке приоритета:
 *
 *  - переменная окружения MC_IDE_UPDATE_MANIFEST — путь к файлу или
 *    http(s)-адрес. Нужна, чтобы проверить обновление на локальной
 *    сборке, не выкладывая релиз наружу;
 *  - `version.json` рядом с приложением — обычный случай, файл попадает
 *    в сборку через electron-builder.
 *
 * Если версия в дескрипторе больше текущей — обновление есть. В дальнейшем
 * этот же сервис можно переключить на GitHub Releases API, не меняя
 * сигнатуры методов.
 */
import { readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app } from "electron";
import { spawn } from "node:child_process";
import { rememberUpdateDir, readUpdateDir } from "./settings.js";

/** Дескриптор релиза: какая версия доступна и откуда её качать. */
type Manifest = { version: string; url: string };

const MANIFEST_ENV = "MC_IDE_UPDATE_MANIFEST";

/**
 * Папка с установщиками, названная пользователем явно.
 *
 * Принимается список, разделённый точкой с запятой: держать ради
 * одного значения целое поле настроек незачем, а нескольких папок
 * на диске у пользователя вполне может быть и две.
 */
const UPDATE_DIR_ENV = "MC_IDE_UPDATE_DIR";

/** Имя установщика, из которого вытаскивается версия. */
const INSTALLER_NAME = /^mc-ide Setup (\d+(?:\.\d+)+)\.exe$/i;

/** Читает дескриптор: из файла или по http(s), в зависимости от источника. */
async function readManifest(source: string): Promise<Manifest> {
  const remote = /^https?:\/\//i.test(source);
  const raw = remote ? await (await fetch(source)).text() : await readFile(source, "utf8");
  const parsed = JSON.parse(raw) as Partial<Manifest>;
  if (typeof parsed.version !== "string" || typeof parsed.url !== "string") {
    throw new Error("В дескрипторе обновления нужны поля version и url.");
  }
  // Адрес без схемы — это файл рядом с дескриптором. Так запись в
  // version.json остаётся рабочей после сборки: electron-builder
  // кладёт дескриптор в dist рядом с установщиками, и относительное
  // имя файла указывает ровно на нужный установщик.
  const local = !remote && !/^[a-z][a-z0-9+.-]*:/i.test(parsed.url) && !isAbsolute(parsed.url);
  return {
    version: parsed.version,
    url: local ? pathToFileURL(resolve(dirname(source), parsed.url)).href : parsed.url,
  };
}

export type UpdateState =
  | { type: "idle" }
  | { type: "checking" }
  | { type: "available"; version: string; url: string }
  | { type: "downloading"; percent: number }
  /**
   * Установщик готов к запуску. `reinstall` — версия совпадает с
   * текущей: сборку пересобрали под тем же номером, и кнопка обязана
   * называть это переустановкой, а не обновлением.
   */
  | { type: "ready"; path: string; version?: string; reinstall?: boolean }
  | { type: "error"; message: string };

type Listener = (state: UpdateState) => void;

export class UpdateService {
  #listeners = new Set<Listener>();
  #state: UpdateState = { type: "idle" };
  /** Папка с установщиком, найденным ранее. null — ещё не искали. */
  #remembered: string | null | undefined;

  on(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  getState(): UpdateState {
    return this.#state;
  }

  #set(state: UpdateState): void {
    this.#state = state;
    for (const listener of this.#listeners) {
      listener(state);
    }
  }

  /** Проверяет наличие обновлений. */
  async check(): Promise<void> {
    this.#set({ type: "checking" });
    const current = app.getVersion();

    // Локальный установщик новее текущей версии — случай «на компе лежит
    // свежий exe»: скачивание не нужно, можно ставить сразу.
    const local = await this.#findLocalInstaller(current);
    if (local) {
      this.#set({
        type: "ready",
        path: local.path,
        version: local.version,
        reinstall: local.reinstall,
      });
      return;
    }

    // Отсутствие дескриптора — не поломка приложения, а отсутствие
    // обновлений: сообщать об этом в интерфейсе незачем.
    for (const source of this.#manifestSources()) {
      let manifest: Manifest;
      try {
        manifest = await readManifest(source);
      } catch {
        continue; // Источник недоступен — пробуем следующий.
      }
      this.#set(
        this.#compare(manifest.version, current) > 0
          ? { type: "available", version: manifest.version, url: manifest.url }
          : { type: "idle" },
      );
      return;
    }
    this.#set({ type: "idle" });
  }

  /**
   * Папки, в которых ищется готовый установщик, в порядке приоритета.
   *
   * Раньше здесь были только «Загрузки» и каталог приложения с его
   * родителем, и этого мало. Собранные `npm run dist` установщики
   * лежат в packages/ide-shell/dist, а само приложение при этом
   * запущено либо из node_modules/electron (dev-режим), либо из
   * распакованной папки win-unpacked — и ни тот, ни другой случай
   * старая проверка не покрывала, из-за чего кнопка обновления
   * выглядела сломанной.
   *
   * Порядок отражает доверие: сначала то, что пользователь назвал
   * сам, потом то, что он подтвердил раньше, и лишь потом догадки.
   */
  async #installerDirs(): Promise<string[]> {
    const exeDir = dirname(app.getPath("exe"));
    const appPath = app.getAppPath();
    const envDirs = (process.env[UPDATE_DIR_ENV] ?? "")
      .split(";")
      .map((dir) => dir.trim())
      .filter((dir) => dir !== "");
    const dirs = [
      ...envDirs,
      await this.#rememberedDir(),
      app.getPath("downloads"),
      exeDir,
      dirname(exeDir),
      // Каталог сборки рядом с исходниками: dev-режим и win-unpacked.
      join(appPath, "dist"),
      dirname(appPath),
    ];
    return [...new Set(dirs.filter((dir): dir is string => Boolean(dir)))];
  }

  /** Папка, найденная при прошлом обновлении. Читается один раз. */
  async #rememberedDir(): Promise<string | null> {
    if (this.#remembered === undefined) {
      this.#remembered = await readUpdateDir();
    }
    return this.#remembered;
  }

  /**
   * Ищет на диске установщик новее текущей версии.
   *
   * Версия, совпадающая с текущей, тоже подходит — но только если
   * более новой не нашлось. Для локальной сборки это и есть суть
   * кнопки: `npm run dist` пересобирает установщик под тем же
   * номером версии, и ставить его нужно так же, как новый.
   */
  async #findLocalInstaller(
    current: string,
  ): Promise<{ path: string; version: string; reinstall: boolean } | null> {
    let newer: { path: string; version: string; reinstall: boolean } | null = null;
    let same: { path: string; version: string; reinstall: boolean } | null = null;
    for (const dir of await this.#installerDirs()) {
      let names: string[];
      try {
        names = await readdir(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        const match = INSTALLER_NAME.exec(name);
        if (!match) {
          continue;
        }
        const version = match[1]!;
        const order = this.#compare(version, current);
        if (order < 0) continue;
        if (order > 0) {
          if (newer === null || this.#compare(version, newer.version) > 0) {
            newer = { path: join(dir, name), version, reinstall: false };
          }
        } else if (same === null) {
          same = { path: join(dir, name), version, reinstall: true };
        }
      }
    }
    const best = newer ?? same;
    if (best !== null) {
      // Запоминаем, где нашли: у установленной копии приложения
      // больше нет других способов угадать папку сборки, а спросить
      // пользователя второй раз — значит заставить его повторить
      // выбор руками.
      this.#remembered = dirname(best.path);
      void rememberUpdateDir(dirname(best.path));
    }
    return best;
  }

  /**
   * Принимает установщик, выбранный пользователем вручную.
   *
   * Кнопка обновления не должна быть тупиком: если папка с
   * установщиками лежит не там, где сервис её ищет, поставить сборку
   * всё равно можно. Версия берётся из имени файла; если её там
   * нет, состояние остаётся просто «готов» — установщик запустится,
   * а подпись будет без версии.
   */
  useLocalInstaller(file: string): void {
    const version = INSTALLER_NAME.exec(basename(file))?.[1];
    const reinstall = version !== undefined && this.#compare(version, app.getVersion()) <= 0;
    this.#remembered = dirname(file);
    void rememberUpdateDir(dirname(file));
    this.#set({ type: "ready", path: file, version, reinstall });
  }

  /** Источники дескриптора: переопределение окружения, затем сборка. */
  #manifestSources(): string[] {
    const sources: string[] = [];
    const override = process.env[MANIFEST_ENV];
    if (override) sources.push(override);
    sources.push(join(app.getAppPath(), "version.json"));
    return sources;
  }

  /** Скачивает установщик новой версии. */
  async download(url: string): Promise<void> {
    this.#set({ type: "downloading", percent: 0 });
    try {
      const data = await this.#fetchBinary(url);
      const path = join(app.getPath("temp"), `mc-ide-update-${Date.now()}.exe`);
      await writeFile(path, data);
      this.#set({ type: "ready", path });
    } catch (error) {
      this.#set({
        type: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * Читает установщик целиком, сообщая о прогрессе.
   *
   * file:// нужен не только для проверок: установщик часто лежит в общей
   * папке или на сетевом диске, и качать его по http оттуда незачем.
   * fetch() такие адреса не берёт, поэтому это отдельная ветка, а не
   * обходной путь. Прогресс в ней не настоящий: файловое чтение не
   * отдаёт chunks, а притворяться было бы враньём в интерфейсе.
   */
  async #fetchBinary(url: string): Promise<Uint8Array> {
    if (/^file:\/\//i.test(url)) {
      return await readFile(fileURLToPath(url));
    }
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const total = Number(response.headers.get("content-length") ?? 0);
    const chunks: Uint8Array[] = [];
    let received = 0;
    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("Нет тела ответа");
    }
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (total > 0 && this.#state.type === "downloading") {
        this.#set({ type: "downloading", percent: Math.round((received / total) * 100) });
      }
    }
    const buffer = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      buffer.set(chunk, offset);
      offset += chunk.length;
    }
    return buffer;
  }

  /**
   * Ставит скачанный (или найденный локально) установщик и перезапускает
   * приложение.
   *
   * Установщик нельзя запускать до выхода приложения, а из умирающего
   * процесса не дождаться конца установки. Поэтому в %TEMP% пишется
   * ASCII-батник, который переживает смерть приложения: ждёт выхода,
   * ставит молча (/S) в тот же каталог, откуда работала версия, запускает
   * новую и подчищает файлы. Пути передаются аргументами: содержимое
   * батника ASCII, кириллица в cmd-файлах читается как OEM и портится.
   */
  quitAndInstall(path: string): void {
    // Renderer не выбирает, что исполнять: запускается только тот файл,
    // который сервис скачал или нашёл сам и отдал в состоянии «ready».
    if (this.#state.type !== "ready" || this.#state.path !== path) {
      throw new Error("Установщик не готов — запустите проверку обновлений заново.");
    }
    const exePath = app.getPath("exe");
    const exeDir = dirname(exePath);
    const script = [
      "@echo off",
      "ping -n 3 127.0.0.1 >nul",
      'set "INSTALLDIR=%~2"',
      // Реальный каталог установки NSIS пишет в ключ деинсталляции:
      // пользователь мог сменить каталог при первой установке.
      'for /f "tokens=2,*" %%a in (' +
        "'reg query \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\mc-ide\" /v InstallLocation 2^>nul" +
        " ^| findstr /i \"InstallLocation\"') do set \"INSTALLDIR=%%b\"",
      'if "%INSTALLDIR%"=="" set "INSTALLDIR=%~2"',
      'if "%INSTALLDIR:~-1%"=="\\" set "INSTALLDIR=%INSTALLDIR:~0,-1%"',
      '"%~1" /S /D=%INSTALLDIR%',
      `start "" "%INSTALLDIR%\\${basename(exePath)}"`,
      'del "%~1"',
      'del "%~f0"',
      "",
    ].join("\r\n");

    const batchPath = join(app.getPath("temp"), `mc-ide-update-${Date.now()}.cmd`);
    void writeFile(batchPath, script, "utf8")
      .then(() => {
        spawn("cmd.exe", ["/d", "/c", batchPath, path, exeDir], {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        }).unref();
      })
      .catch(() => {
        // Батник не записался — ставим напрямую, как раньше, хотя
        // установщик может наткнуться на ещё живое приложение.
        spawn(path, ["/S"], { detached: true, stdio: "ignore" }).unref();
      });
    app.quit();
  }

  /** Сравнивает две строки версий. Возвращает 1, если a > b, -1, если a < b, 0 если равны. */
  #compare(a: string, b: string): number {
    const pa = a.split(".").map(Number);
    const pb = b.split(".").map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const na = pa[i] ?? 0;
      const nb = pb[i] ?? 0;
      if (na > nb) return 1;
      if (na < nb) return -1;
    }
    return 0;
  }
}
