/**
 * Запуск сервера для плагинов (Paper, Folia, Purpur).
 *
 * Всё, что серверу нужно от IDE, происходит здесь:
 *  - ядро скачивается в кэш %APPDATA%/mc-ide/servers (подробности в
 *    @mc-ide/core/servers) и переиспользуется между запусками;
 *  - плагин копируется из build/libs в <проект>/run/server/plugins,
 *    eula.txt выставляется автоматически — без него сервер сразу падает;
 *  - запуск идёт на JDK из каталога IDE (системные Java не трогаются).
 *
 * Пользователь должен сначала собрать плагин кнопкой «Сборка»: jar лежит
 * в build/libs, и без него запускать нечего. Остановка — taskkill по
 * дереву процесса, чтобы умер и сервер, и его дочерние процессы.
 */
import { spawn, type ChildProcess } from "node:child_process";
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import {
  ensureJdk,
  ensureServerJar,
  isAutoServerLoader,
  readManifest,
  type PluginToolchain,
} from "@mc-ide/core";

export type ServerEvent =
  | { type: "output"; chunk: string }
  | { type: "exit"; code: number | null };

type Listener = (event: ServerEvent) => void;

/** Постоянные параметры JVM сервера: разумный минимум для разработки. */
const SERVER_JVM_ARGS = ["-Xms1G", "-Xmx2G"];

export class ServerService {
  #runs = new Map<string, ChildProcess>();
  #starting = new Set<string>();
  #listeners = new Map<string, Set<Listener>>();
  #globalListeners = new Set<(projectDir: string, event: ServerEvent) => void>();

  onAny(listener: (projectDir: string, event: ServerEvent) => void): () => void {
    this.#globalListeners.add(listener);
    return () => {
      this.#globalListeners.delete(listener);
    };
  }

  on(projectDir: string, listener: Listener): () => void {
    let set = this.#listeners.get(projectDir);
    if (!set) {
      set = new Set();
      this.#listeners.set(projectDir, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  isRunning(projectDir: string): boolean {
    return this.#runs.has(projectDir) || this.#starting.has(projectDir);
  }

  /**
   * Подготавливает и запускает сервер. Рвёт ошибкой, если запуск
   * невозможен: renderer видит её через invoke и выводит в консоль.
   */
  async start(projectDir: string): Promise<void> {
    if (this.#runs.has(projectDir) || this.#starting.has(projectDir)) {
      throw new Error(
        "Сервер уже запущен. Остановите его, прежде чем запускать снова.",
      );
    }
    this.#starting.add(projectDir);

    const emit = (event: ServerEvent) => {
      for (const listener of this.#listeners.get(projectDir) ?? []) {
        listener(event);
      }
      for (const listener of this.#globalListeners) {
        listener(projectDir, event);
      }
    };

    try {
      const manifest = await readManifest(projectDir);
      if (!isAutoServerLoader(manifest.loader)) {
        throw new Error(
          "Запуск сервера поддерживается для Paper, Folia и Purpur. Ядро Spigot собирается из исходников через BuildTools и в IDE не запускается.",
        );
      }
      const loader = manifest.loader;
      const version = manifest.gameVersion;
      if (!version) {
        throw new Error(
          "В манифесте проекта нет версии игры — запуск сервера невозможен. Пересоздайте проект.",
        );
      }
      const toolchain = manifest.toolchain as PluginToolchain;

      emit({ type: "output", chunk: `Готовлю сервер ${loader} ${version}…\n` });

      const { jarPath, downloaded } = await ensureServerJar(loader, version);
      emit({
        type: "output",
        chunk: downloaded ? "Ядро скачано.\n" : "Ядро из кэша IDE.\n",
      });

      // Каталог запуска внутри проекта: .gitignore плагинов уже закрывает
      // run/, так что серверный мусор в git не попадёт.
      const runDir = join(projectDir, "run", "server");
      const pluginsDir = join(runDir, "plugins");
      await mkdir(pluginsDir, { recursive: true });

      const pluginJar = await findPluginJar(projectDir);
      if (pluginJar === null) {
        throw new Error(
          "Не найден собранный плагин в build/libs. Сначала нажмите «Сборка».",
        );
      }
      await copyFile(pluginJar, join(pluginsDir, basename(pluginJar)));
      emit({
        type: "output",
        chunk: `Плагин ${basename(pluginJar)} установлен.\n`,
      });

      // Без eula=true сервер сразу завершается с отказом. Ставим сами —
      // как это делают все лаунчеры: пользователь подтверждает eula,
      // открывая и запуская сервер в IDE.
      await writeFile(join(runDir, "eula.txt"), "eula=true\n", "utf8");

      // JVM сервера — из каталога IDE, те же версии, что у сборки.
      const jdk = await ensureJdk(toolchain.javaVersion);
      const java = join(
        jdk.home,
        "bin",
        process.platform === "win32" ? "java.exe" : "java",
      );

      const child = spawn(
        java,
        [...SERVER_JVM_ARGS, "-jar", jarPath, "--nogui"],
        { cwd: runDir, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
      );
      this.#runs.set(projectDir, child);

      const forward = (chunk: Buffer | string) => {
        emit({ type: "output", chunk: chunk.toString() });
      };
      child.stdout?.on("data", forward);
      child.stderr?.on("data", forward);

      const finish = (target: ChildProcess, code: number | null) => {
        // error и close приходят оба: завершаем по первому.
        if (this.#runs.get(projectDir) !== target) {
          return;
        }
        this.#runs.delete(projectDir);
        emit({ type: "exit", code });
      };
      child.on("error", (error) => {
        emit({ type: "output", chunk: `Не удалось запустить JVM: ${error.message}\n` });
        finish(child, 1);
      });
      child.on("close", (code) => finish(child, code));
    } catch (error) {
      this.#starting.delete(projectDir);
      throw error;
    }
  }

  /** Останавливает сервер вместе с дочерними процессами. */
  stop(projectDir: string): void {
    const child = this.#runs.get(projectDir);
    if (!child || child.pid === undefined) {
      return;
    }
    if (process.platform === "win32") {
      // /T обязателен: сервер запускает свои потоки/воркеры.
      spawn("taskkill", ["/pid", String(child.pid), "/f", "/t"], {
        windowsHide: true,
        stdio: "ignore",
      });
      return;
    }
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }

  /** Останавливает все серверы — вызывается при выходе из приложения. */
  stopAll(): void {
    for (const projectDir of [...this.#runs.keys()]) {
      this.stop(projectDir);
    }
  }
}

/**
 * Ищет собранный плагин в build/libs.
 *
 * Точное имя jar задаёт build.gradle: archives_base_name и plugin_version
 * из gradle.properties. Если имя не совпало (версию поменяли, не
 * пересобрали) — берём последний по алфавиту jar без префикса original-.
 */
async function findPluginJar(projectDir: string): Promise<string | null> {
  const base = await readProperty(projectDir, "archives_base_name");
  const version = await readProperty(projectDir, "plugin_version");
  const libsDir = join(projectDir, "build", "libs");
  if (base && version) {
    const exact = join(libsDir, `${base}-${version}.jar`);
    try {
      await stat(exact);
      return exact;
    } catch {
      // точного имени нет — ищем по каталогу ниже
    }
  }
  try {
    const jars = (await readdir(libsDir)).filter(
      (name) => name.endsWith(".jar") && !name.startsWith("original-"),
    );
    // Gradle складывает jar стабильно; сортировка по имени даёт
    // последний по времени (номера сборок растут с версией).
    jars.sort();
    return jars.length > 0 ? join(libsDir, jars[jars.length - 1]!) : null;
  } catch {
    return null;
  }
}

async function readProperty(
  projectDir: string,
  key: string,
): Promise<string | null> {
  try {
    const raw = await readFile(join(projectDir, "gradle.properties"), "utf8");
    const line = raw
      .split(/\r?\n/)
      .find((l) => l.trimStart().startsWith(`${key}=`));
    return line ? line.trim().slice(key.length + 1).trim() : null;
  } catch {
    return null;
  }
}