/**
 * Чтение и запись project.json — манифеста проекта.
 *
 * Манифест не является источником истины для кода: он хранит только то,
 * что IDE знает о проекте и чего нет в его файлах (зафиксированные версии,
 * выбранный генератор). Ничего, что можно вывести из build.gradle, сюда
 * не дублируется намеренно.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LOADER_IDS, type ProjectManifest } from "./types.js";
import { transliterate } from "./translit.js";

export const MANIFEST_FILE = "project.json";

export class ManifestError extends Error {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super(message);
    this.name = "ManifestError";
  }
}

export function manifestPath(projectDir: string): string {
  return join(projectDir, MANIFEST_FILE);
}

export async function readManifest(projectDir: string): Promise<ProjectManifest> {
  const path = manifestPath(projectDir);
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    throw new ManifestError("В проекте нет project.json — это не проект mc-ide", projectDir);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ManifestError(
      `project.json не читается: ${error instanceof Error ? error.message : String(error)}`,
      projectDir,
    );
  }

  return validateManifest(parsed, projectDir);
}

export async function writeManifest(
  projectDir: string,
  manifest: ProjectManifest,
): Promise<void> {
  await writeFile(manifestPath(projectDir), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

function validateManifest(value: unknown, projectDir: string): ProjectManifest {
  if (typeof value !== "object" || value === null) {
    throw new ManifestError("project.json: ожидался объект", projectDir);
  }
  const record = value as Record<string, unknown>;
  const required = ["schemaVersion", "name", "modId", "loader", "toolchain"] as const;
  for (const key of required) {
    if (record[key] === undefined) {
      throw new ManifestError(`project.json: отсутствует поле "${key}"`, projectDir);
    }
  }
  if (record.schemaVersion !== 1) {
    throw new ManifestError(
      `project.json: неподдерживаемая версия формата ${String(record.schemaVersion)}`,
      projectDir,
    );
  }
  if (!(LOADER_IDS as readonly unknown[]).includes(record.loader)) {
    throw new ManifestError(`project.json: неизвестный лоадер "${String(record.loader)}"`, projectDir);
  }
  // У песочницы версии игры нет по определению. У всех остальных типов
  // проекта она обязательна: без неё непонятно, под что собирать код.
  if (record.loader !== "sandbox" && typeof record.gameVersion !== "string") {
    throw new ManifestError('project.json: отсутствует поле "gameVersion"', projectDir);
  }
  return record as unknown as ProjectManifest;
}

/** mod id должен соответствовать требованию загрузчиков: [a-z][a-z0-9_]{1,63} */
export function isValidModId(modId: string): boolean {
  return /^[a-z][a-z0-9_]{1,63}$/.test(modId);
}

/** Имя папки проекта: без пробелов и запрещённых символов Windows. */
export function isValidDirName(dirName: string): boolean {
  return /^[a-zA-Z0-9._-]+$/.test(dirName) && !/^\.+$/.test(dirName);
}

/** Базовый пакет Java. */
export function isValidPackage(name: string): boolean {
  return /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/.test(name);
}

/** Превращает произвольное имя в допустимый mod id. */
export function suggestModId(name: string): string {
  // Кириллица транслитерируется до чистки: без этого «Угольные печи»
  // целиком вырезалось и подсказкой становился общий фолбэк my_mod.
  const base = transliterate(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  if (base.length < 2) {
    return "my_mod";
  }
  return /^[0-9]/.test(base) ? `mod_${base}` : base;
}

/** Превращает имя в допустимое имя папки. */
export function suggestDirName(name: string): string {
  const base = transliterate(name)
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9._-]+/g, "")
    .replace(/^[.-]+/, "");
  return base.length > 0 ? base : "minecraft-mod";
}

/** Превращает имя в допустимый пакет. */
export function suggestPackage(name: string): string {
  const segments = transliterate(name)
    .toLowerCase()
    // Подчёркивание — допустимый символ Java-идентификатора, и имя
    // «craft_update» должно остаться одним сегментом пакета. Раньше оно
    // резалось на два, и в дереве проекта появлялись папки craft/update
    // вместо одной craft_update.
    .split(/[^a-zA-Z0-9_]+/)
    .map((s) => s.replace(/^_+|_+$/g, ""))
    .filter(Boolean)
    // Имя, начинающееся с цифры, и служебное слово Java пакетом быть
    // не могут: javac откажется их компилировать.
    .map((s) => (/^\d/.test(s) || JAVA_RESERVED.has(s) ? `p${s}` : s));
  const joined = segments.join(".");
  if (joined.length === 0 || /^\d/.test(joined)) {
    return "com.example.mod";
  }
  return joined;
}

/** Служебные слова Java: сегментом пакета быть не могут. */
const JAVA_RESERVED = new Set([
  "abstract", "assert", "boolean", "break", "byte", "case", "catch", "char",
  "class", "const", "continue", "default", "do", "double", "else", "enum",
  "extends", "final", "finally", "float", "for", "goto", "if", "implements",
  "import", "instanceof", "int", "interface", "long", "native", "new",
  "package", "private", "protected", "public", "return", "short", "static",
  "strictfp", "super", "switch", "synchronized", "this", "throw", "throws",
  "transient", "try", "void", "volatile", "while", "true", "false", "null",
  "_", "var", "record", "sealed", "permits", "yield",
]);