/**
 * Сервис обновлений: проверка наличия новой версии, скачивание установщика
 * и перезапуск приложения.
 *
 * Откуда берётся информация о новой версии (в порядке приоритета):
 *
 *  1. переменная окружения MC_IDE_UPDATE_MANIFEST — файл или http(s)-адрес
 *     с полями version/url; нужна для проверки обновления на локальной
 *     сборке, не выкладывая релиз наружу;
 *  2. **GitHub Releases API** — последний опубликованный релиз репозитория
 *     (тег `vX.Y.Z` и установщик среди ассетов). Это основной источник:
 *     вшитый в приложение `version.json` статичен и новые версии сам по
 *     себе никогда не покажет;
 *  3. `version.json` рядом с приложением — запасной вариант, если GitHub
 *     недоступен (нет сети, лимит запросов API).
 *
 * Если версия из источника больше текущей (`app.getVersion()`) — обновление
 * доступно и его можно скачать. Локальный установщик в папке загрузок
 * используется только когда новых версий в сети нет: иначе старый
 * установщик «переустановки» перекрывал бы свежий релиз с GitHub.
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
const GITHUB_REPO = "zefitallc/mc-ide";
const GITHUB_LATEST_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

function userAgent(): string {
  try {
    return `mc-ide/${app.getVersion()}`;
  } catch {
    return "mc-ide";
  }
}

/**
 * Последний релиз с GitHub: тег `vX.Y.Z` и ссылка на установщик из ассетов.
 * Черновики и предрелизы пропускаются — обновление должно быть стабильным.
 */
async function readGithubLatestRelease(): Promise<Manifest> {
  const response = await fetch(GITHUB_LATEST_API, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": userAgent(),
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub API ответил ${response.status}`);
  }
  const release = (await response.json()) as {
    tag_name?: string;
    draft?: boolean;
    prerelease?: boolean;
    assets?: Array<{ name?: string; browser_download_url?: string }>;
  };
  if (release.draft || release.prerelease) {
    throw new Error("Последний релиз на GitHub — черновик или предрелиз.");
  }
  const version = String(release.tag_name ?? "").replace(/^v/i, "");
  if (!/^\d+(?:\.\d+)+$/.test(version)) {
    throw new Error("У релиза на GitHub нераспознанный тег версии.");
  }
  const assets = (release.assets ?? []).filter(
    (asset): asset is { name: string; browser_download_url: string } =>
      typeof asset.name === "string" &&
      typeof asset.browser_download_url === "string" &&
      /\.exe$/i.test(asset.name),
  );
  const installer =
    assets.find((asset) => /setup/i.test(asset.name)) ??
    assets.find((asset) => new RegExp(version.replace(/\./g, "\\.") + "\\.exe$", "i").test(asset.name)) ??
    assets[0];
  if (!installer) {
    throw new Error("В последнем релизе GitHub нет exe-установщика.");
  }
  return { version, url: installer.browser_download_url };
}

/**
 * Папка с установщиками, названная пользователем явно.
 *
 * Принимается список, разделённый точкой с запятой: держать ради
 * одного значения целое поле настроек незачем, а нескольких папок
 * на диске у пользователя вполне может быть и две.
 */
const UPDATE_DIR_ENV = "MC_IDE_UPDATE_DIR";

/**
 * Имя установщика, из которого вытаскивается версия.
 *
 * GitHub не разрешает пробелы в именах ассетов и заменяет их точками
 * («mc-ide.Setup.0.1.18.exe»), поэтому принимаем оба варианта написания —
 * и «mc-ide Setup 0.1.18.exe», и «mc-ide.Setup.0.1.18.exe».
 */
const INSTALLER_NAME = /^mc-ide[ .]Setup[ .](\d+(?:\.\d+)+)\.exe$/i;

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

    // 1. Сначала спрашиваем сеть: сначала переопределение окружения, затем
    //    последний релиз GitHub, затем вшитый version.json как запасной.
    //    Недоступный источник — не ошибка: просто пробуем следующий.
    const remoteSources: Array<() => Promise<Manifest>> = [];
    const override = process.env[MANIFEST_ENV];
    if (override) remoteSources.push(() => readManifest(override));
    remoteSources.push(readGithubLatestRelease);
    for (const source of this.#manifestSources()) {
      if (source === override) continue;
      remoteSources.push(() => readManifest(source));
    }

    let remote: Manifest | null = null;
    for (const load of remoteSources) {
      try {
        remote = await load();
        break;
      } catch {
        // Источник недоступен — пробуем следующий.
      }
    }

    // На GitHub (или в дескрипторе) есть версия новее текущей — предлагаем
    // скачать именно её, даже если рядом на диске лежит старый установщик.
    if (remote && this.#compare(remote.version, current) > 0) {
      this.#set({ type: "available", version: remote.version, url: remote.url });
      return;
    }

    // 2. Новее в сети ничего нет — смотрим локальные установщики:
    //    «свежий exe в загрузках» ставится сразу, без скачивания, а
    //    установщик той же версии предлагает переустановку.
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

    // 3. Ни новых версий, ни установщиков — обновлений нет.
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
    // Версию запоминаем до перехода в «скачивание», чтобы кнопка
    // «Установить … и перезапустить» называла нужный номер.
    const version = this.#state.type === "available" ? this.#state.version : undefined;
    this.#set({ type: "downloading", percent: 0 });
    try {
      const data = await this.#fetchBinary(url);
      const path = join(app.getPath("temp"), `mc-ide-update-${Date.now()}.exe`);
      await writeFile(path, data);
      this.#set({ type: "ready", path, version });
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
   * Установщик нельзя запускать до выхода приложения: файлы ещё заняты, и
   * NSIS не сможет их заменить. Поэтому в %TEMP% пишется ASCII-батник,
   * который переживает смерть приложения и:
   *  1. ждёт завершения именно этого процесса по PID (до ~60 секунд), а не
   *     фиксированные две секунды — IDE с Gradle и языковым сервером может
   *     закрываться дольше, и раньше «Установить и перезапустить» запускало
   *     установщик поверх ещё работающей версии;
   *  2. на всякий случай добивает оставшийся процесс (`taskkill /PID … /F` —
   *     без /T: батник сам является потомком процесса IDE, и дерево процессов
   *     убило бы его до запуска установщика) и ждёт, пока файлы освободятся;
   *  3. ставит установщик молча (/S) в реальный каталог установки из ключа
   *     деинсталляции (пользователь мог сменить папку при установке);
   *  4. запускает новую версию и подчищает установщик и сам батник.
   *
   * Ход обновления пишется в %TEMP%\mc-ide-update.log — если что-то пошло не
   * так, по нему видно, на каком шаге и с каким кодом всё остановилось.
   * Пути и PID передаются аргументами: содержимое батника ASCII, кириллица в
   * cmd-файлах читается как OEM и портится.
   */
  quitAndInstall(path: string): void {
    // Renderer не выбирает, что исполнять: запускается только тот файл,
    // который сервис скачал или нашёл сам и отдал в состоянии «ready».
    if (this.#state.type !== "ready" || this.#state.path !== path) {
      throw new Error("Установщик не готов — запустите проверку обновлений заново.");
    }
    const exePath = app.getPath("exe");
    const exeDir = dirname(exePath);
    const exeName = basename(exePath);
    const script = [
      "@echo off",
      "setlocal",
      'set "LOG=%TEMP%\\mc-ide-update.log"',
      'echo [%DATE% %TIME%] start update >> "%LOG%"',
      'set "INSTALLDIR="',
      // Реальный каталог установки NSIS пишет в ключ деинсталляции: сначала
      // ключ `mc-ide` (наши сборки), затем ключ по GUID (старые сборки
      // electron-builder), и только потом — папка запущенного exe.
      'for /f "tokens=2,*" %%a in (' +
        "'reg query \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\mc-ide\" /v InstallLocation 2^>nul" +
        " ^| findstr /i \"InstallLocation\"') do set \"INSTALLDIR=%%b\"",
      'if not defined INSTALLDIR for /f "tokens=2,*" %%a in (' +
        "'reg query \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\52a724c7-b8c6-5f50-8d53-90dcef26fcce\" /v InstallLocation 2^>nul" +
        " ^| findstr /i \"InstallLocation\"') do set \"INSTALLDIR=%%b\"",
      'if not defined INSTALLDIR set "INSTALLDIR=%~2"',
      'if "%INSTALLDIR:~-1%"=="\\" set "INSTALLDIR=%INSTALLDIR:~0,-1%"',
      'echo install dir: "%INSTALLDIR%" >> "%LOG%"',
      // Ждём, пока завершится процесс IDE, из которого запущено обновление.
      // Список процессов пишем в файл, а не в конвейер `tasklist | find`:
      // в скрытом отсоединённом cmd конвейер иногда оставляет find висеть,
      // и обновление застревало до перезагрузки.
      'set "WAITFILE=%TEMP%\\mc-ide-wait-%~3.tmp"',
      "set tries=0",
      ":wait_exit",
      'tasklist /FI "PID eq %~3" /NH > "%WAITFILE%" 2>nul',
      'find " %~3 " "%WAITFILE%" >nul 2>nul',
      "if errorlevel 1 goto wait_done",
      "set /a tries+=1",
      "if %tries% GEQ 60 goto wait_done",
      "ping -n 2 127.0.0.1 >nul",
      "goto wait_exit",
      ":wait_done",
      // Если IDE так и не закрылась за отведённое время — завершаем только сам
      // процесс, БЕЗ /T: этот батник — тоже потомок процесса IDE, и
      // `taskkill /PID … /T` убил бы сам себя до запуска установщика.
      "taskkill /PID %~3 /F >nul 2>nul",
      // Ждём, пока система отпустит файлы завершённого процесса.
      "set tries=0",
      ":settle",
      'tasklist /FI "PID eq %~3" /NH > "%WAITFILE%" 2>nul',
      'find " %~3 " "%WAITFILE%" >nul 2>nul',
      "if errorlevel 1 goto wait_released",
      "set /a tries+=1",
      "if %tries% GEQ 15 goto wait_released",
      "ping -n 2 127.0.0.1 >nul",
      "goto settle",
      ":wait_released",
      'del "%WAITFILE%" >nul 2>nul',
      ":install",
      'echo [%TIME%] running installer: "%~1" /S /D=%INSTALLDIR% >> "%LOG%"',
      'ping -n 2 127.0.0.1 >nul',
      '"%~1" /S /D=%INSTALLDIR%',
      'echo installer exit code: %ERRORLEVEL% >> "%LOG%"',
      'ping -n 2 127.0.0.1 >nul',
      'if exist "%INSTALLDIR%\\' + exeName + '" (',
      '  echo [%TIME%] starting ' + exeName + ' >> "%LOG%"',
      '  start "" "%INSTALLDIR%\\' + exeName + '"',
      ")",
      'ping -n 3 127.0.0.1 >nul',
      'del "%~1" >nul 2>nul',
      'del "%~f0" >nul 2>nul',
      "",
    ].join("\r\n");

    const batchPath = join(app.getPath("temp"), `mc-ide-update-${Date.now()}.cmd`);
    void writeFile(batchPath, script, "utf8")
      .then(() => {
        spawn("cmd.exe", ["/d", "/c", batchPath, path, exeDir, String(process.pid)], {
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
