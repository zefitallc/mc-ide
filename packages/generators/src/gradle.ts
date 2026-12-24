/**
 * Запуск Gradle с правильной JVM.
 *
 * Главная особенность: Gradle запускается на JDK, который может быть
 * выше того, под что компилируется мод. Для проекта под Minecraft
 * 1.21.11 мод собирается под Java 21, но Gradle и Loom требуют JVM 25.
 * Если этого не учесть, первая же сборка падает с
 * "Dependency requires at least JVM runtime version 25".
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { access, constants } from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { ensureJdk, type JdkInfo } from "@mc-ide/core";

export type GradleTaskName =
  | "build"
  | "classes"
  | "runClient"
  | "runServer"
  | "runData"
  | "clean"
  | "test";

export type GradleRunOptions = {
  projectDir: string;
  task: GradleTaskName;
  /** major-версия JVM, на которой должен работать Gradle */
  runtimeJava: number;
  /** Обработчик вывода. */
  onOutput?: (chunk: string) => void;
  /** Дополнительные аргументы после задачи. */
  extraArgs?: string[];
};

export class JdkMissingError extends Error {
  constructor(
    readonly major: number,
    message: string,
  ) {
    super(message);
    this.name = "JdkMissingError";
  }
}

export type GradleRun = {
  process: ChildProcess;
  /** Промис, резолвящийся в код завершения. */
  finished: Promise<number>;
  /** Останавливает Gradle и все дочерние процессы (в том числе игру). */
  stop: () => void;
};

/**
 * Ищет подходящую JVM, скачивая её при необходимости.
 * Системные установки не изменяются: всё ставится в каталог IDE.
 */
export async function resolveRuntimeJdk(major: number): Promise<JdkInfo> {
  try {
    return await ensureJdk(major);
  } catch (error) {
    throw new JdkMissingError(
      major,
      `Не удалось подготовить JDK ${major}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/**
 * Эффективный GRADLE_USER_HOME для запуска Gradle.
 *
 * Gradle передаёт classpath своему worker-демону аргументным файлом
 * (@file), а JDK раскрывает такие файлы в системной (ANSI) кодировке.
 * Если путь содержит не-ASCII символы — например, профиль «C:\Users\Даниил»
 * — classpath разъезжается, и компиляция мода падает на
 * "Could not find or load main class worker.org.gradle.process.internal.worker.GradleWorkerMain".
 * Обычные задачи и сам демон при этом работают: они получают classpath
 * аргументами командной строки, а Windows передаёт их в Unicode; ломается
 * ровно worker-демон, который Gradle запускает, когда тулчейн-версия Java
 * отличается от JVM демона (для NeoForge под Minecraft 1.21 это Java 21).
 *
 * Лечение — собственный каталог Gradle на ASCII-пути:
 * C:\Users\Public\mc-ide-gradle-<хэш>. Junction не подходит: JVM
 * канонизирует его обратно в исходный путь с кириллицей. Первый запуск
 * качает дистрибутив и тулчейны в этот каталог (как это делает и сам
 * Gradle для ~/.gradle), дальше он переиспользуется.
 */
export function gradleUserHome(): string {
  const explicit = process.env.GRADLE_USER_HOME;
  const home = explicit ?? join(homedir(), ".gradle");
  if (process.platform !== "win32" || /^[\x00-\x7F]*$/.test(home)) {
    return home;
  }
  try {
    return asciiGradleHome(home);
  } catch {
    // Не удалось создать ASCII-каталог (нет прав на C:\Users\Public) —
    // отдаём исходный путь: сборка либо пройдёт, либо упадёт с той же
    // ошибкой worker-демона, но с понятным выводом Gradle.
    return home;
  }
}

function asciiGradleHome(home: string): string {
  const hash = createHash("sha1").update(home.toLowerCase()).digest("hex").slice(0, 8);
  const asciiHome = join("C:\\Users\\Public", `mc-ide-gradle-${hash}`);
  if (!existsSync(asciiHome)) {
    mkdirSync(asciiHome, { recursive: true });
  }
  return asciiHome;
}

/** Запускает Gradle-задачу. */
export async function runGradle(options: GradleRunOptions): Promise<GradleRun> {
  const jdk = await resolveRuntimeJdk(options.runtimeJava);

  const wrapper = await findGradlew(options.projectDir);
  if (!wrapper) {
    throw new Error(
      `В проекте нет gradlew: ${options.projectDir}. Проект создан не mc-ide или файлы удалены.`,
    );
  }

  const args = [options.task, "--console=plain", ...(options.extraArgs ?? [])];
  const isWindows = process.platform === "win32";
  const spawnCommand = gradleSpawnCommand(wrapper, args);

  const child = spawn(spawnCommand.file, spawnCommand.args, {
    cwd: options.projectDir,
    // На Windows gradlew.bat требует shell; на Unix вызываем напрямую,
    // иначе аргументы разъезжаются по кавычкам.
    shell: isWindows,
    windowsHide: true,
    env: {
      ...process.env,
      JAVA_HOME: jdk.home,
      PATH: `${join(jdk.home, "bin")}${isWindows ? ";" : ":"}${process.env.PATH ?? ""}`,
      // Gradle должен брать ровно ту JVM, которую мы выбрали, а не
      // ту, что лежит в JAVA_HOME по умолчанию.
      GRADLE_JAVA_HOME: jdk.home,
      // Домашний каталог Gradle: обычный путь, либо ASCII-junction для
      // не-ASCII профилей Windows (см. gradleUserHome выше).
      GRADLE_USER_HOME: gradleUserHome(),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const forward = (data: Buffer | string) => {
    options.onOutput?.(data.toString());
  };
  child.stdout?.on("data", forward);
  child.stderr?.on("data", forward);

  const finished = new Promise<number>((resolve) => {
    child.on("close", (code, signal) => {
      if (code !== null) {
        resolve(code);
        return;
      }
      // Процесс убит сигналом: считаем это успешной остановкой,
      // а не ошибкой сборки.
      resolve(signal ? 0 : 1);
    });
    child.on("error", (error) => {
      options.onOutput?.(`Не удалось запустить Gradle: ${error.message}\n`);
      resolve(1);
    });
  });

  return {
    process: child,
    finished,
    stop: () => stopProcessTree(child),
  };
}

/**
 * Командная строка для запуска gradlew.
 *
 * На Windows .bat запускается через cmd, и путь с пробелом без кавычек
 * делится по первому же слову: вместо «C:\Проект по умолчанию\gradlew.bat»
 * cmd пытается исполнить «C:\Проект». Node при shell: true сам ничего не
 * экранирует, поэтому кавычки ставим сами: внешние cmd отрежет в режиме
 * /s, внутренние отделяют исполняемый файл от аргументов.
 */
export function gradleSpawnCommand(
  wrapper: string,
  args: string[],
): { file: string; args: string[] } {
  if (process.platform !== "win32") {
    return { file: wrapper, args };
  }
  const quote = (value: string) =>
    /[\s"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  return { file: [quote(wrapper), ...args.map(quote)].join(" "), args: [] };
}

async function findGradlew(projectDir: string): Promise<string | null> {
  const candidates =
    process.platform === "win32"
      ? [join(projectDir, "gradlew.bat"), join(projectDir, "gradlew")]
      : [join(projectDir, "gradlew")];
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.F_OK);
      return candidate;
    } catch {
      // пробуем следующий
    }
  }
  return null;
}

/**
 * Останавливает дерево процессов. На Windows игра запускается отдельным
 * процессом JVM, поэтому taskkill с флагом /T обязателен, иначе
 * Minecraft останется висеть после Stop.
 */
function stopProcessTree(child: ChildProcess): void {
  if (child.pid === undefined) {
    return;
  }
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/f", "/t"], {
      windowsHide: true,
      stdio: "ignore",
    });
    return;
  }
  try {
    process.kill(-child.pid!, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
}

/** Собирает ли Gradle прямо сейчас. Используется индикатором в UI. */
export function isBuildRunning(activeRuns: Iterable<GradleRun>): boolean {
  for (const run of activeRuns) {
    if (run.process.exitCode === null && run.process.signalCode === null) {
      return true;
    }
  }
  return false;
}