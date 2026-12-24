/**
 * Поиск и установка JDK, которыми IDE управляет сама.
 *
 * Источник — Eclipse Temurin через Adoptium API v3. Ничего не ставится
 * в систему: JDK распаковывается в %APPDATA%/mc-ide/jdks/<major>/.
 * Системные установки Java IDE не трогает.
 *
 *   GET https://api.adoptium.net/v3/assets/latest/<major>/hotspot
 *        ?architecture=x64&heap_size=normal&image_type=jdk&os=windows&vendor=eclipse
 */
import { createWriteStream } from "node:fs";
import { chmod, copyFile, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { spawn } from "node:child_process";
import { paths } from "./paths.js";
import { httpGetBuffer } from "./http.js";

const ADOPTIUM = "https://api.adoptium.net/v3";

type AdoptiumBinary = {
  image_type: string;
  jdk_version: number;
  os: string;
  architecture: string;
  package: {
    name: string;
    link: string;
    size: number;
    checksum: string;
  };
};

type AdoptiumAsset = {
  binary: AdoptiumBinary;
};

export type JdkInfo = {
  /** Major-версия, например 21 или 25 */
  major: number;
  /** Полный путь к корню JDK */
  home: string;
  /** Откуда взялся этот JDK */
  source: "managed" | "system";
};

function osName(): string {
  if (process.platform === "win32") return "windows";
  if (process.platform === "darwin") return "mac";
  return "linux";
}

function archName(): string {
  return process.arch === "arm64" ? "aarch64" : "x64";
}

/** Куда IDE распаковывает JDK нужной major-версии. */
export function managedJdkDir(major: number): string {
  return join(paths.jdks, String(major));
}

/**
 * Ищет уже установленный JDK нужной major-версии.
 * Сначала среди JDK, скачанных IDE, потом в системе.
 */
export async function findJdk(major: number): Promise<JdkInfo | null> {
  const managed = managedJdkDir(major);
  if (await hasJavaBinary(managed)) {
    return { major, home: managed, source: "managed" };
  }

  const systemHome = process.env.JAVA_HOME;
  if (systemHome && (await javaMajorOf(systemHome)) === major) {
    return { major, home: systemHome, source: "system" };
  }

  const onPath = await locateOnPath();
  if (onPath && (await javaMajorOf(onPath)) === major) {
    return { major, home: onPath, source: "system" };
  }

  return null;
}

/**
 * Возвращает JDK нужной версии, скачивая его при необходимости.
 * Это единственное место, где IDE что-либо устанавливает.
 */
export async function ensureJdk(major: number): Promise<JdkInfo> {
  const existing = await findJdk(major);
  if (existing) {
    return existing;
  }

  const asset = await fetchAdoptiumAsset(major);
  if (!asset) {
    throw new Error(
      `Не удалось найти JDK ${major} в Eclipse Temurin и нет установленного в системе`,
    );
  }

  const targetDir = managedJdkDir(major);
  const downloadsDir = await downloadsCacheDir();
  const stagingDir = join(downloadsDir, `staging-${major}`);
  await mkdir(downloadsDir, { recursive: true });
  await rm(stagingDir, { recursive: true, force: true });
  await mkdir(stagingDir, { recursive: true });

  const archive = join(downloadsDir, asset.package.name);
  await downloadFile(asset.package.link, archive);
  await extractArchive(archive, stagingDir);
  await rm(archive, { force: true });

  // Temurin распаковывает содержимое в подпапку вида jdk-21.0.5+11.
  // Находим её и переносим содержимое на место: держать JDK в
  // версионированной подпапке незачем, путь должен быть стабильным.
  const inner = await resolveInnerJdkDir(stagingDir);
  // Прежнюю установку не удаляем до успешного переноса новой: если
  // перенос упадёт, вместо пустого каталога останется живой JDK.
  const backupDir = join(downloadsDir, `backup-${major}`);
  await rm(backupDir, { recursive: true, force: true });
  const hadExisting = await pathIsDir(targetDir);
  if (hadExisting) {
    await rename(targetDir, backupDir);
  }
  try {
    await renameOrCopy(inner, targetDir);
  } catch (error) {
    await rm(targetDir, { recursive: true, force: true }).catch(() => {});
    if (hadExisting) {
      await rename(backupDir, targetDir).catch(() => {});
    }
    throw error;
  }
  await rm(backupDir, { recursive: true, force: true });
  await rm(stagingDir, { recursive: true, force: true });

  await chmod(join(targetDir, "bin", javaBinaryName()), 0o755).catch(() => {});
  return { major, home: targetDir, source: "managed" };
}

/** rename, а на разных дисках — рекурсивное копирование. */
async function renameOrCopy(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
    return;
  } catch {
    // Не сработало на разных устройствах — копируем
  }
  await copyDir(from, to);
}

async function fetchAdoptiumAsset(major: number): Promise<AdoptiumBinary | null> {
  const url =
    `${ADOPTIUM}/assets/latest/${major}/hotspot` +
    `?architecture=${archName()}&heap_size=normal&image_type=jdk` +
    `&os=${osName()}&vendor=eclipse`;

  const response = await fetch(url, { headers: { "User-Agent": "mc-ide" } });
  if (!response.ok) {
    return null;
  }
  const assets = (await response.json()) as AdoptiumAsset[];
  return assets[0]?.binary ?? null;
}

function javaBinaryName(): string {
  return process.platform === "win32" ? "java.exe" : "java";
}

/** Проверяет, что в каталоге есть исполняемый файл java. */
export async function hasJavaBinary(home: string): Promise<boolean> {
  try {
    const info = await stat(join(home, "bin", javaBinaryName()));
    return info.isFile();
  } catch {
    return false;
  }
}

/** Определяет major-версию Java в каталоге, запуская `java -version`. */
export async function javaMajorOf(home: string): Promise<number | null> {
  return await new Promise((resolve) => {
    const child = spawn(join(home, "bin", javaBinaryName()), ["-version"], {
      windowsHide: true,
    });
    let out = "";
    child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.on("error", () => resolve(null));
    child.on("close", () => {
      // Формат: openjdk version "21.0.5" 2024-10-15
      const match = /version "(\d+)/.exec(out);
      resolve(match?.[1] ? Number.parseInt(match[1], 10) : null);
    });
  });
}

/** Ищет java в PATH. */
async function locateOnPath(): Promise<string | null> {
  const pathVar = process.env.PATH ?? "";
  // Разделитель зависит от платформы: на POSIX это двоеточие, и точка
  // с запятой резала бы список в один «путь» целиком.
  const separator = process.platform === "win32" ? ";" : ":";
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean)
      : [""];
  for (const dir of pathVar.split(separator)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = join(dir, `java${ext.toLowerCase()}`);
      if (await hasJavaBinaryFile(candidate)) {
        // Поднимаемся на уровень выше bin/
        return join(dir, "..");
      }
    }
  }
  return null;
}

async function hasJavaBinaryFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/** Каталог для скачанных архивов и промежуточной распаковки. */
async function downloadsCacheDir(): Promise<string> {
  return join(paths.jdks, ".cache");
}

async function downloadFile(url: string, destination: string): Promise<void> {
  const buffer = Buffer.from(await httpGetBuffer(url));
  await pipeline(Readable.from(buffer), createWriteStream(destination));
}

/**
 * Распаковка архива Temurin. Формат зависит от ОС:
 * Windows — zip через PowerShell, macOS/Linux — tar.gz.
 */
async function extractArchive(archive: string, targetDir: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const isWindows = process.platform === "win32";
    if (isWindows) {
      // -EncodedCommand вместо -Command: имя архива приходит из ответа
      // API, а путь может содержать любые символы. В открытой командной
      // строке кавычка в пути ломала бы команду, а в худшем случае —
      // выполняла посторонний код.
      const script =
        `Expand-Archive -LiteralPath '${psQuote(archive)}' ` +
        `-DestinationPath '${psQuote(targetDir)}' -Force`;
      const encoded = Buffer.from(script, "utf16le").toString("base64");
      const child = spawn("powershell", ["-NoProfile", "-EncodedCommand", encoded], {
        windowsHide: true,
      });
      child.on("error", reject);
      child.on("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`Распаковка архива упала с кодом ${code}`)),
      );
      return;
    }
    const child = spawn("tar", ["-xzf", archive, "-C", targetDir], { stdio: "ignore" });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`Распаковка архива упала с кодом ${code}`)),
    );
  });
}

/** Одинарные кавычки внутри PS-строки удваиваются. */
function psQuote(value: string): string {
  return value.replace(/'/g, "''");
}

async function pathIsDir(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Temurin распаковывает содержимое в подпапку вида jdk-21.0.5+11.
 * Если внутри targetDir ровно одна папка и в ней есть bin/java —
 * возвращаем её.
 */
async function resolveInnerJdkDir(root: string): Promise<string> {
  const entries = await readdir(root, { withFileTypes: true });
  const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  if (dirs.length === 1) {
    const inner = join(root, dirs[0]!);
    if (await hasJavaBinary(inner)) {
      return inner;
    }
  }
  return root;
}

async function copyDir(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  const entries = await readdir(from, { withFileTypes: true });
  for (const entry of entries) {
    const src = join(from, entry.name);
    const dest = join(to, entry.name);
    if (entry.isDirectory()) {
      await copyDir(src, dest);
    } else {
      await copyFile(src, dest);
    }
  }
}