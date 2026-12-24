/**
 * Установка и запуск Eclipse JDT Language Server.
 *
 * jdtls — это Eclipse-приложение на Java: отдельный процесс, общение по
 * LSP через stdin/stdout. Распространяется как p2-архив с config.ini и
 * plugins/, установки в систему не требует.
 */
import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  fetchJdtlsRelease,
  hasJavaBinary,
  httpGetBuffer,
  javaMajorOf,
  PINNED_JDTLS_VERSION,
  paths,
} from "@mc-ide/core";

/** Каталог установленного jdtls для указанной версии. */
export function jdtlsHome(version: string): string {
  return join(paths.toolchains, `jdtls-${version}`);
}

export type JdtlsStatus = "missing" | "ready" | "broken";

/**
 * Каталог с config.ini для текущей платформы.
 *
 * В архиве лежит по каталогу на каждую платформу: config_win,
 * config_mac, config_linux и варианты для arm. Рядом есть пары с
 * префиксом `_ss` — это урезанные наборы бандлов, и они нерабочие:
 * jdtls падает на старте с NoClassDefFoundError, потому что
 * JavaLanguageServerPlugin сразу обращается к m2e, а в них его нет.
 * В config_win бандлов 106 против 74 в config_ss_win.
 */
export function platformConfigDir(): string {
  const { platform, arch } = process;
  const isArm = arch === "arm64";
  if (platform === "win32") return "config_win";
  if (platform === "darwin") return isArm ? "config_mac_arm" : "config_mac";
  return isArm ? "config_linux_arm" : "config_linux";
}

/**
 * Проверяет установку.
 *
 * "broken" означает, что распаковка наполовину удалась: каталог
 * платформенной конфигурации есть, а plugins отсутствует. Такое
 * бывает при прерванной загрузке, и лечится повторной распаковкой.
 */
export async function jdtlsStatus(version = PINNED_JDTLS_VERSION): Promise<JdtlsStatus> {
  const home = jdtlsHome(version);
  try {
    await stat(join(home, platformConfigDir(), "config.ini"));
  } catch {
    return "missing";
  }
  try {
    const entries = await readdir(join(home, "plugins"));
    return entries.length > 0 ? "ready" : "broken";
  } catch {
    return "broken";
  }
}

export class JdtlsInstallError extends Error {
  readonly reason: unknown;
  constructor(message: string, reason?: unknown) {
    super(message);
    this.name = "JdtlsInstallError";
    this.reason = reason;
  }
}

/** Скачивает и распаковывает jdtls, если его ещё нет. */
export async function ensureJdtls(
  version = PINNED_JDTLS_VERSION,
  onProgress?: (message: string) => void,
): Promise<string> {
  const home = jdtlsHome(version);
  if ((await jdtlsStatus(version)) === "ready") {
    return home;
  }

  onProgress?.(`Скачиваем Eclipse JDT LS ${version}`);
  const release = await fetchJdtlsRelease(version);
  const stagingDir = join(paths.toolchains, `.staging-${version}`);
  const archivePath = join(paths.toolchains, release.archiveName);

  await rm(stagingDir, { recursive: true, force: true });
  await mkdir(stagingDir, { recursive: true });

  try {
    onProgress?.(`Загрузка ${release.archiveName}`);
    await writeFile(archivePath, Buffer.from(await httpGetBuffer(release.url)));

    onProgress?.("Распаковка");
    await extractTarGz(archivePath, stagingDir);
    await rm(archivePath, { force: true });

    // Архив распаковывается прямо в корень установки: plugins/,
    // features/ и config_*/ лежат на верхнем уровне. Искать
    // вложенную папку не нужно — раньше это приводило к тому,
    // что устанавливался один config.ini из config_win.
    await rm(home, { recursive: true, force: true });
    await moveDir(stagingDir, home);
    onProgress?.("JDT LS установлен");
    return home;
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    await rm(archivePath, { force: true }).catch(() => {});
    throw new JdtlsInstallError(
      `Не удалось установить JDT LS ${version}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      error,
    );
  }
}

/**
 * jdtls требует Java 21 или новее. Переиспользуем ту JVM, которая уже
 * есть: системную или скачанную IDE ранее для сборки проектов.
 */
export async function resolveJdtlsJava(): Promise<{ home: string; major: number }> {
  const candidates: string[] = [];
  if (process.env.JAVA_HOME) {
    candidates.push(process.env.JAVA_HOME);
  }
  // JDK, скачанные IDE — ими же мы собираем проекты
  for (const major of [25, 21, 17]) {
    candidates.push(join(paths.jdks, String(major)));
  }

  for (const home of candidates) {
    if (!(await hasJavaBinary(home))) continue;
    const major = await javaMajorOf(home);
    if (major !== null && major >= 21) {
      return { home, major };
    }
  }

  throw new JdtlsInstallError(
    "JDT LS требует Java 21 или новее, подходящей JVM не найдено. " +
      "Откройте проект — IDE скачает подходящую JDK автоматически.",
  );
}

export type JdtlsCommand = {
  command: string;
  args: string[];
  cwd: string;
};

/**
 * Собирает команду запуска jdtls.
 *
 * Формат соответствует тому, как запускает сам Eclipse Equinox:
 * лаунчер-jar из plugins/ плюс каталог с config.ini, переданный
 * через -configuration. Имена лаунчера и состав бандлов меняются от
 * сборки к сборке, поэтому берутся из файлов, а не из констант.
 *
 * Рабочим каталогом обязан быть корень установки: в config.ini пути
 * к бандлам относительные и разрешаются относительно него.
 */
export async function buildJdtlsCommand(
  home: string,
  javaHome: string,
): Promise<JdtlsCommand> {
  const launcher = await findEquinoxLauncher(home);
  const configDir = join(home, platformConfigDir());
  const config = await readConfigIni(join(configDir, "config.ini"));

  const application = config["eclipse.application"] ?? "org.eclipse.jdt.ls.core.id1";

  const args: string[] = [
    // На Java 21+ модульная система закрывает доступ к внутренним
    // пакетам, которые jdtls использует через reflection.
    "--add-modules=ALL-SYSTEM",
    "--add-opens=java.base/java.util=ALL-UNNAMED",
    "--add-opens=java.base/java.lang=ALL-UNNAMED",
    `-Declipse.application=${application}`,
    "-jar",
    launcher,
    "-configuration",
    configDir,
    // Рабочее дерево jdtls (индекс проекта, состояние импорта).
    // По умолчанию оно создалось бы рядом с домашним каталогом
    // пользователя, что IDE не имеет права трогать.
    "-data",
    join(home, "workspace"),
  ];

  return {
    command: join(javaHome, "bin", process.platform === "win32" ? "java.exe" : "java"),
    args,
    cwd: home,
  };
}

async function findEquinoxLauncher(home: string): Promise<string> {
  const plugins = join(home, "plugins");
  const entries = await readdir(plugins).catch(() => [] as string[]);
  const launcher = entries.find((name) =>
    /^org\.eclipse\.equinox\.launcher_.*\.jar$/.test(name),
  );
  if (!launcher) {
    throw new JdtlsInstallError(
      `В каталоге ${plugins} нет org.eclipse.equinox.launcher. Архив распакован неверно.`,
    );
  }
  return join(plugins, launcher);
}

/** Разбор config.ini. Формат — свойства Java, но с двоеточиями. */
async function readConfigIni(path: string): Promise<Record<string, string>> {
  const raw = await readFile(path, "utf8");
  const result: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf(":");
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();
    result[key] = value;
  }
  return result;
}

/** Распаковка .tar.gz системным tar (присутствует в Windows 10+). */
async function extractTarGz(archive: string, targetDir: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn("tar", ["-xzf", archive, "-C", targetDir], {
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", () => reject(new Error("Не удалось запустить tar")));
    child.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`tar завершился с кодом ${code}: ${stderr.trim()}`)),
    );
  });
}

/**
 * Переносит распакованный каталог на место установки.
 *
 * Содержимое стехиометрически то, что лежит в staging, поэтому
 * копировать с последующим удалением нет смысла: rename дешевле,
 * а прерванный перенос не оставит «наполовину готовой» установки.
 */
async function moveDir(from: string, to: string): Promise<void> {
  // Каталог назначения обязан существовать до переноса: rename
  // не создаёт промежуточные каталоги и падает с ENOENT.
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from)) {
    await rename(join(from, entry), join(to, entry));
  }
  await rm(from, { recursive: true, force: true });
}
