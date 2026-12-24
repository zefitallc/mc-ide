/**
 * Настоящие текстуры предметов Minecraft для GUI-студии.
 *
 * Источники по приоритету:
 *  1. выбранный пользователем ресурспак (ZIP/JAR) — assets/minecraft/textures/item/...;
 *  2. установленный клиент из %APPDATA%\.minecraft\versions\<версия>\<версия>.jar;
 *  3. кэш Gradle fabric-loom: ~/.gradle/caches/fabric-loom/<версия>/minecraft-client.jar
 *     (а также minecraft-merged.jar) — он появляется после первой же сборки мода.
 *
 * JAR — это ZIP, поэтому разбираем его сами (EOCD → центральный каталог →
 * локальные заголовки): так не нужна команда jar и внешние библиотеки.
 * Найденные PNG кэшируются в памяти, на диск ничего не копируется.
 */
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { dialog } from "electron";

type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
};

/** Имена файлов текстур, которые отличаются от простого <material>.png. */
const SPECIAL_TEXTURES: Record<string, string[]> = {
  compass: ["item/compass_00.png", "item/compass.png"],
  clock: ["item/clock_00.png", "item/clock.png"],
  recovery_compass: ["item/compass_00.png"],
  crafting_table: ["block/crafting_table_top.png"],
  chest: ["item/chest.png"],
  furnace: ["block/furnace_front.png"],
  enchanting_table: ["block/enchanting_table_top.png"],
  ender_chest: ["block/ender_chest.png"],
};

function findEocd(buffer: Buffer): number {
  const minimum = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minimum; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

function readZipDirectory(buffer: Buffer): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>();
  const eocd = findEocd(buffer);
  if (eocd < 0) return entries;
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  for (let index = 0; index < count; index++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    if (offset + 46 + nameLength > buffer.length) break;
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    entries.set(name, { name, method, compressedSize, uncompressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function readZipEntry(buffer: Buffer, entry: ZipEntry): Buffer | null {
  const { localOffset } = entry;
  if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) return null;
  const nameLength = buffer.readUInt16LE(localOffset + 26);
  const extraLength = buffer.readUInt16LE(localOffset + 28);
  const start = localOffset + 30 + nameLength + extraLength;
  const end = start + entry.compressedSize;
  if (end > buffer.length) return null;
  const raw = buffer.subarray(start, end);
  try {
    if (entry.method === 0) return Buffer.from(raw);
    if (entry.method === 8) return inflateRawSync(raw);
  } catch {
    // Повреждённая запись — считаем, что текстуры нет.
  }
  return null;
}

/** Возможные пути текстуры внутри ресурспака/клиента для Material. */
function candidatePaths(material: string): string[] {
  const name = material.toLowerCase().replace(/[^a-z0-9_]/g, "");
  const paths: string[] = [];
  const special = SPECIAL_TEXTURES[name];
  if (special) {
    for (const item of special) paths.push(item);
  }
  paths.push(`item/${name}.png`, `item/${name}_00.png`);
  return Array.from(new Set(paths)).map((relative) => `assets/minecraft/textures/${relative}`);
}

type Archive = {
  path: string;
  label: string;
  buffer: Buffer;
  entries: Map<string, ZipEntry>;
  textures: Map<string, string | null>;
};

const archives = new Map<string, Archive>();

async function loadArchive(path: string, label: string): Promise<Archive | null> {
  const cached = archives.get(path);
  if (cached) return cached;
  try {
    const buffer = await readFile(path);
    const entries = readZipDirectory(buffer);
    if (entries.size === 0) return null;
    if (archives.size >= 6) archives.clear();
    const archive: Archive = { path, label, buffer, entries, textures: new Map() };
    archives.set(path, archive);
    return archive;
  } catch {
    return null;
  }
}

function textureFromArchive(archive: Archive, material: string): string | null {
  const key = material.toLowerCase().replace(/[^a-z0-9_]/g, "");
  if (!key) return null;
  if (archive.textures.has(key)) return archive.textures.get(key) ?? null;
  let result: string | null = null;
  for (const texturePath of candidatePaths(key)) {
    const entry = archive.entries.get(texturePath);
    if (!entry) continue;
    const data = readZipEntry(archive.buffer, entry);
    if (data && data.length > 8 && data.subarray(0, 4).toString("latin1") === "\x89PNG") {
      result = `data:image/png;base64,${data.toString("base64")}`;
      break;
    }
  }
  archive.textures.set(key, result);
  return result;
}

function sortVersionsDescending(names: string[]): string[] {
  return [...names].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

type ArchiveCandidate = { path: string; label: string };

async function safeReaddir(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** Клиентские JAR из установленного Minecraft и кэша Gradle (fabric-loom). */
async function findVanillaArchives(): Promise<ArchiveCandidate[]> {
  const candidates: ArchiveCandidate[] = [];
  const appData = process.env.APPDATA ?? join(homedir(), "AppData", "Roaming");
  const minecraftDir = process.env.MC_IDE_MINECRAFT_DIR || join(appData, ".minecraft");

  // Официальный лаунчер: versions/<версия>/<версия>.jar
  const versionsDir = join(minecraftDir, "versions");
  for (const version of sortVersionsDescending(await safeReaddir(versionsDir))) {
    const jar = join(versionsDir, version, `${version}.jar`);
    if (existsSync(jar)) {
      candidates.push({ path: jar, label: `Minecraft ${version}` });
    }
  }

  // Кэш Gradle fabric-loom — появляется после первой сборки мода Fabric.
  const loomDir = join(homedir(), ".gradle", "caches", "fabric-loom");
  for (const version of sortVersionsDescending(await safeReaddir(loomDir))) {
    for (const name of ["minecraft-client.jar", "minecraft-merged.jar"]) {
      const jar = join(loomDir, version, name);
      if (existsSync(jar)) {
        candidates.push({ path: jar, label: `Minecraft ${version} (кэш Gradle)` });
      }
    }
  }

  return candidates;
}

export type McAssetsResult = {
  source: "pack" | "minecraft" | "none";
  label: string;
  textures: Record<string, string>;
};

/** Найти текстуры предметов: сначала в ресурспаке, затем в клиенте Minecraft. */
export async function resolveItemTextures(
  names: string[],
  packPath?: string,
): Promise<McAssetsResult> {
  const requested = Array.from(
    new Set(
      names
        .map((name) => name.toLowerCase().replace(/[^a-z0-9_]/g, ""))
        .filter((name) => name.length > 0),
    ),
  );
  const textures: Record<string, string> = {};
  if (requested.length === 0) return { source: "none", label: "", textures };

  if (packPath && existsSync(packPath)) {
    const archive = await loadArchive(packPath, basename(packPath));
    if (archive) {
      for (const name of requested) {
        const texture = textureFromArchive(archive, name);
        if (texture) textures[name.toUpperCase()] = texture;
      }
      if (Object.keys(textures).length > 0) {
        return { source: "pack", label: archive.label, textures };
      }
    }
  }

  let source: McArchivesSource = "none";
  let label = "";
  for (const candidate of await findVanillaArchives()) {
    const archive = await loadArchive(candidate.path, candidate.label);
    if (!archive) continue;
    let added = 0;
    for (const name of requested) {
      const key = name.toUpperCase();
      if (textures[key]) continue;
      const texture = textureFromArchive(archive, name);
      if (texture) {
        textures[key] = texture;
        added += 1;
      }
    }
    if (added > 0) {
      source = "minecraft";
      label = archive.label;
    }
    if (Object.keys(textures).length >= requested.length) break;
  }

  return { source, label, textures };
}

type McArchivesSource = "pack" | "minecraft" | "none";

/** Диалог выбора ресурспака (ZIP или JAR). */
export async function pickResourcePack(): Promise<string | null> {
  const appData = process.env.APPDATA ?? join(homedir(), "AppData", "Roaming");
  const packsDir = join(appData, ".minecraft", "resourcepacks");
  const result = await dialog.showOpenDialog({
    title: "Ресурспак или клиент Minecraft (ZIP/JAR)",
    properties: ["openFile"],
    filters: [{ name: "Ресурспак или клиент (ZIP, JAR)", extensions: ["zip", "jar"] }],
    defaultPath: existsSync(packsDir) ? packsDir : undefined,
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0] ?? null;
}
