/**
 * Экспорт GUI-студии в главном процессе: ZIP-архив и отдельные файлы.
 *
 * ZIP собирается здесь, без внешних библиотек: файлов немного, а
 * хранить их нужно с корректными CRC32 и центральным каталогом, чтобы
 * архив открывался и Проводником Windows, и любым распаковщиком.
 */
import { deflateRawSync } from "node:zlib";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { app, dialog } from "electron";

export type GuiExportEntry = {
  path: string;
  content: string;
  encoding?: "utf8" | "base64";
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { time: number; date: number } {
  const time =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((Math.floor(date.getSeconds() / 2)) & 0x1f);
  const dateBits =
    (((Math.max(1980, date.getFullYear()) - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { time, date: dateBits };
}

/** Безопасный путь внутри архива: без ведущих слэшей, дисков и «..». */
function safeEntryPath(raw: string): string | null {
  const segments = raw
    .replace(/\\/g, "/")
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment !== "" && segment !== "." && segment !== ".." && !segment.includes(":"));
  if (segments.length === 0) return null;
  return segments.join("/");
}

/** Минимальный ZIP (deflate + store) с UTF-8 именами. */
export function buildZip(entries: Array<{ name: string; data: Buffer; compress: boolean }>): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const { time, date } = dosDateTime(new Date());

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const crc = crc32(entry.data);
    let method = 0;
    let payload = entry.data;
    if (entry.compress && entry.data.length > 0) {
      const deflated = deflateRawSync(entry.data, { level: 9 });
      if (deflated.length < entry.data.length) {
        method = 8;
        payload = deflated;
      }
    }

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // флаг UTF-8 имён
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    const centralEntry = Buffer.alloc(46);
    centralEntry.writeUInt32LE(0x02014b50, 0);
    centralEntry.writeUInt16LE(20, 4);
    centralEntry.writeUInt16LE(20, 6);
    centralEntry.writeUInt16LE(0x0800, 8);
    centralEntry.writeUInt16LE(method, 10);
    centralEntry.writeUInt16LE(time, 12);
    centralEntry.writeUInt16LE(date, 14);
    centralEntry.writeUInt32LE(crc, 16);
    centralEntry.writeUInt32LE(payload.length, 20);
    centralEntry.writeUInt32LE(entry.data.length, 24);
    centralEntry.writeUInt16LE(nameBuf.length, 28);
    centralEntry.writeUInt16LE(0, 30);
    centralEntry.writeUInt16LE(0, 32);
    centralEntry.writeUInt16LE(0, 34);
    centralEntry.writeUInt16LE(0, 36);
    centralEntry.writeUInt32LE(0, 38);
    centralEntry.writeUInt32LE(offset, 42);

    chunks.push(local, nameBuf, payload);
    central.push(centralEntry, nameBuf);
    offset += local.length + nameBuf.length + payload.length;
  }

  const centralOffset = offset;
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...chunks, centralBuf, end]);
}

function defaultDirectory(preferred?: string): string {
  if (preferred && isAbsolute(preferred)) return preferred;
  return app.getPath("downloads");
}

function fileFilterByName(name: string): { name: string; extensions: string[] } {
  const ext = extname(name).replace(/^\./, "").toLowerCase();
  switch (ext) {
    case "zip":
      return { name: "ZIP-архив", extensions: ["zip"] };
    case "java":
      return { name: "Java-код", extensions: ["java"] };
    case "json":
      return { name: "JSON", extensions: ["json"] };
    case "md":
      return { name: "Markdown", extensions: ["md"] };
    default:
      return { name: "Все файлы", extensions: ["*"] };
  }
}

/** Собрать ZIP из файлов GUI-студии и сохранить через диалог. */
export async function exportGuiZip(ctx: {
  defaultName: string;
  files: GuiExportEntry[];
  defaultDir?: string;
}): Promise<{ canceled: boolean; savedPath?: string }> {
  const dir = defaultDirectory(ctx.defaultDir);
  const name = `${basename(ctx.defaultName || "gui").replace(/[\\/:*?"<>|]+/g, "-")}`;
  const fileName = name.toLowerCase().endsWith(".zip") ? name : `${name}.zip`;
  const result = await dialog.showSaveDialog({
    title: "Сохранить GUI-архив",
    defaultPath: join(dir, fileName),
    filters: [{ name: "ZIP-архив", extensions: ["zip"] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };

  const entries: Array<{ name: string; data: Buffer; compress: boolean }> = [];
  for (const file of ctx.files) {
    const entryName = safeEntryPath(file.path);
    if (!entryName) continue;
    const data = file.encoding === "base64" ? Buffer.from(file.content, "base64") : Buffer.from(file.content, "utf8");
    entries.push({ name: entryName, data, compress: file.encoding !== "base64" });
  }
  if (entries.length === 0) {
    throw new Error("Архив пуст — нечего сохранять.");
  }
  const savedPath = result.filePath.toLowerCase().endsWith(".zip") ? result.filePath : `${result.filePath}.zip`;
  await mkdir(dirname(savedPath), { recursive: true });
  await writeFile(savedPath, buildZip(entries));
  return { canceled: false, savedPath };
}

/** Сохранить один текстовый файл экспорта (Java, JSON, Markdown). */
export async function saveGuiExportFile(ctx: {
  defaultName: string;
  content: string;
  encoding?: "utf8" | "base64";
  defaultDir?: string;
}): Promise<{ canceled: boolean; savedPath?: string }> {
  const dir = defaultDirectory(ctx.defaultDir);
  const name = basename(ctx.defaultName || "export.txt").replace(/[\\/:*?"<>|]+/g, "-");
  const result = await dialog.showSaveDialog({
    title: "Сохранить файл",
    defaultPath: join(dir, name),
    filters: [fileFilterByName(name)],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  const data = ctx.encoding === "base64" ? Buffer.from(ctx.content, "base64") : Buffer.from(ctx.content, "utf8");
  await mkdir(dirname(result.filePath), { recursive: true });
  await writeFile(result.filePath, data);
  return { canceled: false, savedPath: result.filePath };
}
