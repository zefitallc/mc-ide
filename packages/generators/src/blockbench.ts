/**
 * Совместимость с Blockbench.
 *
 * Два направления, оба работают с ресурсами элемента и не трогают
 * Java-класс:
 *
 * Импорт — экспорт Blockbench «Java Block/Item» (модель JSON + PNG рядом
 * с ней): модель ложится в assets/<modid>/models/…, а каждая текстура —
 * отдельным файлом <name>_<key>.png в textures/…, ссылки переписываются
 * на ресурсы мода. Элемент помечается modelSource: "blockbench", и
 * редактор при сохранении не заменяет модель процедурной.
 *
 * Экспорт — сборка .bbmodel проекта Blockbench из текущей модели
 * элемента (куб-модель или импортированная): текстуры встраиваются
 * как data: URL, из блоков строятся кубы outliner'а. Файл кладётся в
 * .mcide/blockbench/<name>.bbmodel и открывается в Blockbench (или
 * выделяется в проводнике). Это стартовая точка редактирования: после
 * правок пользователь экспортирует её обратно «Java Block/Item» и
 * импортирует через importBlockbenchModel.
 */
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, sep } from "node:path";
import { placeholderPng, type ElementKind } from "./elements.js";

const NAME_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

/** Модель Java Block/Item — то, что экспортирует Blockbench. */
type JavaModelJson = {
  parent?: string;
  textures?: Record<string, string>;
  elements?: JavaBox[];
  display?: unknown;
};

type JavaBox = {
  from?: number[];
  to?: number[];
  rotation?: { origin?: number[]; axis?: string; angle?: number; rescale?: boolean };
  faces?: Record<string, { uv?: number[]; texture?: string }>;
};

export type BlockbenchImportResult = {
  /** Записанные файлы, от корня проекта. */
  written: string[];
  /** Ключи текстур, чьи PNG найти рядом с экспортом не удалось. */
  missingTextures: string[];
};

/**
 * Импорт модели из Blockbench в элемент.
 *
 * Пишет только модель и PNG текстур: Java-класс не трогает, а блокстейт,
 * модель предметной формы и items.json генератор пересоздаст при
 * сохранении сам — они лишь ссылаются на модель по имени ресурса, и имя
 * у элемента то же.
 */
export async function importBlockbenchModel(ctx: {
  projectDir: string;
  modId: string;
  kind: ElementKind;
  name: string;
  /** Путь к экспортированному Blockbench JSON (Java Block/Item). */
  modelJsonPath: string;
}): Promise<BlockbenchImportResult> {
  const { projectDir, modId, kind, name, modelJsonPath } = ctx;
  if (!NAME_PATTERN.test(name)) {
    throw new Error(
      "Имя реестра: строчные латинские буквы, цифры и подчёркивание, начинается с буквы (например, coal_brick).",
    );
  }
  const model = await readJavaModel(modelJsonPath);

  const assetsDir = join(projectDir, "src", "main", "resources", "assets", modId);
  const texDir = join(assetsDir, "textures", kind === "block" ? "block" : "item");
  const modelDir = join(assetsDir, "models", kind === "block" ? "block" : "item");
  const jsonDir = dirname(modelJsonPath);

  const written: string[] = [];
  const missingTextures: string[] = [];
  const newTextures: Record<string, string> = {};

  for (const [key, value] of Object.entries(model.textures ?? {})) {
    if (typeof value !== "string" || value.trim() === "") {
      // Экспорт мог содержать ссылку на «родительскую» текстуру (#var) —
      // импортировать такой файл PNG нельзя, но и ломать ключ не нужно.
      newTextures[key] = value;
      missingTextures.push(key);
      continue;
    }
    const pngPath = await findTexturePng(jsonDir, value);
    if (pngPath) {
      const fileName = `${name}_${key}.png`;
      await mkdir(texDir, { recursive: true });
      await writeFile(join(texDir, fileName), await readFile(pngPath));
      newTextures[key] = `${modId}:${kind === "block" ? "block" : "item"}/${name}_${key}`;
      written.push(rel(projectDir, join(texDir, fileName)));
    } else {
      // PNG рядом с экспортом нет: оставляем ссылку как есть — она может
      // указывать на ванильную текстуру minecraft:…, и импорт не должен
      // её «исправлять».
      newTextures[key] = value;
      missingTextures.push(key);
    }
  }

  const modelPath = join(modelDir, `${name}.json`);
  await mkdir(modelDir, { recursive: true });
  await writeFile(modelPath, `${JSON.stringify({ ...model, textures: newTextures }, null, 2)}\n`, "utf8");
  written.push(rel(projectDir, modelPath));

  return { written, missingTextures };
}

/**
 * Сборка .bbmodel-проекта Blockbench из текущей модели элемента.
 *
 * Для сгенерированной куб-модели (без elements — родитель cube_all /
 * item/generated) строится полный куб 0..16 со всех сторон: это удобная
 * стартовая точка для детализации в Blockbench. Для импортированных
 * моделей блоки переносятся как есть (координаты, грани и UV, поворот).
 *
 * Возвращает путь к созданному .bbmodel.
 */
export async function exportBlockbenchProject(ctx: {
  projectDir: string;
  modId: string;
  kind: ElementKind;
  name: string;
}): Promise<string> {
  const { projectDir, modId, kind, name } = ctx;
  if (!NAME_PATTERN.test(name)) {
    throw new Error(
      "Имя реестра: строчные латинские буквы, цифры и подчёркивание, начинается с буквы (например, coal_brick).",
    );
  }

  const assetsDir = join(projectDir, "src", "main", "resources", "assets", modId);
  const modelPath = join(assetsDir, "models", kind === "block" ? "block" : "item", `${name}.json`);

  let model: JavaModelJson;
  try {
    model = JSON.parse(await readFile(modelPath, "utf8")) as JavaModelJson;
  } catch {
    // Модели на диске нет (элемент ещё не создан — бывает из диалога):
    // собираем тот же дефолт, что сгенерировал бы генератор.
    model =
      kind === "block"
        ? { parent: "minecraft:block/cube_all", textures: { all: `${modId}:block/${name}` } }
        : { parent: "minecraft:item/generated", textures: { layer0: `${modId}:item/${name}` } };
  }

  const textures = Object.fromEntries(
    Object.entries(model.textures ?? {}).filter(([, value]) => typeof value === "string"),
  ) as Record<string, string>;

  // Каждую ссылку на текстуру разворачиваем в PNG проекта; ванильные
  // minecraft:… и чужие пространства имён дают null — их слот получит
  // заглушку, чтобы грани кубов остались валидными.
  const resolvedByValue = new Map<string, string | null>();
  for (const value of Object.values(textures)) {
    if (!resolvedByValue.has(value)) {
      resolvedByValue.set(value, await resolveTextureFile(assetsDir, value));
    }
  }

  const slots = new Map<string, number>();
  const bbTextures: Record<string, unknown>[] = [];
  const textureIndexByKey = new Map<string, number>();
  let firstSize: { width: number; height: number } | null = null;
  for (const [key, value] of Object.entries(textures)) {
    let index = slots.get(value);
    if (index === undefined) {
      index = bbTextures.length;
      slots.set(value, index);
      const pngPath = resolvedByValue.get(value);
      if (pngPath) {
        const data = await readFile(pngPath);
        firstSize ??= pngSize(data);
        bbTextures.push({
          path: pngPath,
          name: key,
          folder: kind === "block" ? "block" : "item",
          source: `data:image/png;base64,${data.toString("base64")}`,
          id: randomUUID(),
          particle: true,
          render_mode: "default",
        });
      } else {
        bbTextures.push({
          path: "",
          name: key,
          folder: kind === "block" ? "block" : "item",
          source: `data:image/png;base64,${placeholderPng(name).toString("base64")}`,
          id: randomUUID(),
          particle: true,
        });
      }
    }
    textureIndexByKey.set(key, index);
  }

  const textureWidth = firstSize?.width ?? 16;
  const textureHeight = firstSize?.height ?? 16;

  const elements: Record<string, unknown>[] = [];
  const outliner: Record<string, unknown>[] = [];

  const pushBox = (box: {
    from: number[];
    to: number[];
    faces: Record<string, { uv?: number[]; texture: number }>;
    rotation?: number[];
    origin?: number[];
  }) => {
    const uuid = randomUUID();
    const boxName = elements.length === 0 ? "Cube" : `Cube ${elements.length + 1}`;
    elements.push({
      name: boxName,
      box_uv: 1,
      rescale: false,
      locked: false,
      from: box.from,
      to: box.to,
      autouv: 0,
      color: 0,
      origin: box.origin ?? [8, 0, 8],
      rotation: box.rotation ?? [0, 0, 0],
      uuid,
      faces: box.faces,
    });
    outliner.push({
      name: boxName,
      origin: box.origin ?? [8, 0, 8],
      color: 0,
      uuid,
      export: true,
      mirror: false,
      children: [],
    });
  };

  const boxes = Array.isArray(model.elements) ? (model.elements as JavaBox[]) : [];
  if (boxes.length === 0) {
    // Сгенерированная модель без элементов: стартуем полным кубом.
    const texKey =
      kind === "block" ? firstKey(textures, "all") : firstKey(textures, "layer0", "all");
    const texIndex = texKey !== undefined ? (textureIndexByKey.get(texKey) ?? 0) : 0;
    const faces: Record<string, { uv: number[]; texture: number }> = {};
    for (const dir of ["north", "east", "south", "west", "up", "down"]) {
      faces[dir] = { uv: [0, 0, 16, 16], texture: texIndex };
    }
    pushBox({ from: [0, 0, 0], to: [16, 16, 16], faces });
  } else {
    for (const box of boxes) {
      const from = normalizeVec(box.from, [0, 0, 0]);
      const to = normalizeVec(box.to, [16, 16, 16]);
      const rotation = boxRotation(box.rotation);
      const faces: Record<string, { uv?: number[]; texture: number }> = {};
      for (const dir of ["down", "up", "north", "south", "west", "east"]) {
        const face = box.faces?.[dir];
        if (!face) continue;
        // Ссылка на текстуру у грани — ключ карты textures, возможно
        // с префиксом «#» (родительская ссылка, остаётся без изменений).
        const key = String(face.texture ?? "").replace(/^#/, "");
        const index = textureIndexByKey.get(key);
        if (index === undefined) continue;
        const uv =
          Array.isArray(face.uv) && face.uv.length === 4
            ? scaleUv(face.uv, textureWidth, textureHeight)
            : boxUv(dir, from, to, textureWidth, textureHeight);
        faces[dir] = { uv, texture: index };
      }
      pushBox({ from, to, faces, rotation: rotation.values, origin: rotation.origin });
    }
  }

  const bbmodel = {
    meta: {
      format_version: "4.10",
      model_format: kind === "block" ? "java_block" : "java_item",
      box_uv: true,
    },
    name: `${name}.bbmodel`,
    model_identifier: `${modId}:${name}`,
    box_uv: true,
    texture_width: textureWidth,
    texture_height: textureHeight,
    textures: bbTextures,
    elements,
    outliner,
  };

  const outPath = join(projectDir, ".mcide", "blockbench", `${name}.bbmodel`);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(bbmodel, null, 2), "utf8");
  return outPath;
}

/** Читает и проверяет модель Java Block/Item из файла. */
async function readJavaModel(modelJsonPath: string): Promise<JavaModelJson> {
  let model: JavaModelJson;
  try {
    model = JSON.parse(await readFile(modelJsonPath, "utf8")) as JavaModelJson;
  } catch {
    throw new Error(
      `Файл «${basename(modelJsonPath)}» — не JSON или не прочитался. Blockbench экспортирует модели как JSON (Java Block/Item).`,
    );
  }
  if (
    typeof model !== "object" ||
    model === null ||
    typeof model.textures !== "object" ||
    model.textures === null
  ) {
    throw new Error(
      `Файл «${basename(modelJsonPath)}» не похож на модель Java Block/Item: в нём нет карты текстур «textures».`,
    );
  }
  return model;
}

/**
 * Базовое имя файла текстуры из значения в карте textures:
 * «block/stone» и «modid:block/stone.png» оба дают «stone».
 */
function textureBaseName(value: string): string {
  let name = value;
  const colon = name.indexOf(":");
  if (colon >= 0) name = name.slice(colon + 1);
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  if (slash >= 0) name = name.slice(slash + 1);
  return name.replace(/\.png$/i, "").toLowerCase();
}

/**
 * Ищет PNG рядом с экспортированной моделью.
 *
 * Blockbench кладёт текстуры рядом с JSON, но пути в карте textures —
 * ресурсные («block/foo» → файл «foo.png»), поэтому ищем по базовому
 * имени с обходом вложенных папок (глубина ограничена — сканировать
 * весь диск нельзя).
 */
async function findTexturePng(root: string, value: string, depth = 0): Promise<string | null> {
  const base = textureBaseName(value);
  if (!base) return null;
  const exact = join(root, `${base}.png`);
  if (await exists(exact)) return exact;
  if (depth >= 4) return null;
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const found = await findTexturePng(join(root, entry.name), base, depth + 1);
    if (found) return found;
  }
  return null;
}

/** Разворачивает ссылку на текстуру в PNG внутри проекта (или null). */
async function resolveTextureFile(assetsDir: string, value: string): Promise<string | null> {
  const colon = value.indexOf(":");
  let path: string;
  if (colon >= 0) {
    const namespace = value.slice(0, colon);
    if (namespace === "minecraft") return null; // ванильная — файла в проекте нет
    path = value.slice(colon + 1);
  } else {
    path = value;
  }
  const parts = path.replace(/\.png$/i, "").replaceAll("\\", "/").split("/").filter(Boolean);
  if (parts.length === 0) return null;
  const png = join(assetsDir, "textures", ...parts) + ".png";
  return (await exists(png)) ? png : null;
}

function normalizeVec(value: unknown, fallback: number[]): number[] {
  return Array.isArray(value) && value.length >= 3
    ? [Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0]
    : fallback;
}

function firstKey(map: Record<string, string>, ...preferred: string[]): string | undefined {
  for (const key of preferred) {
    if (key in map) return key;
  }
  return Object.keys(map)[0];
}

/** Поворот блока Java-модели → поворот куба Blockbench. */
function boxRotation(
  rot: { origin?: number[]; axis?: string; angle?: number } | undefined,
): { values: number[]; origin: number[] } {
  const origin = Array.isArray(rot?.origin)
    ? [Number(rot.origin[0]) || 0, Number(rot.origin[1]) || 0, Number(rot.origin[2]) || 0]
    : [8, 8, 8];
  const angle = Number(rot?.angle) || 0;
  const axis = rot?.axis ?? "y";
  const values = [0, 0, 0];
  // Экспортёр Blockbench (Java Block/Item) хранит угол оси Y с обратным
  // знаком относительно своего редактора, поэтому разворачиваем его.
  if (axis === "x") values[0] = angle;
  else if (axis === "z") values[2] = angle;
  else values[1] = -angle;
  return { values, origin };
}

/** Масштаб UV из «16-дольной» сетки модели в пиксели текстуры. */
function scaleUv(uv: number[], width: number, height: number): number[] {
  const u0 = uv[0] ?? 0;
  const v0 = uv[1] ?? 0;
  const u1 = uv[2] ?? 0;
  const v1 = uv[3] ?? 0;
  if (width === 16 && height === 16) return [u0, v0, u1, v1];
  return [(u0 * width) / 16, (v0 * height) / 16, (u1 * width) / 16, (v1 * height) / 16];
}

/** Стандартный Box UV для грани куба — как в Blockbench. */
function boxUv(dir: string, from: number[], to: number[], width: number, height: number): number[] {
  const fx = from[0] ?? 0;
  const fy = from[1] ?? 0;
  const fz = from[2] ?? 0;
  const tx = to[0] ?? 0;
  const ty = to[1] ?? 0;
  const tz = to[2] ?? 0;
  let uv: number[];
  switch (dir) {
    case "north": uv = [fx, 16 - ty, tx, 16 - fy]; break;
    case "south": uv = [16 - tx, 16 - ty, 16 - fx, 16 - fy]; break;
    case "west": uv = [fz, 16 - ty, tz, 16 - fy]; break;
    case "east": uv = [16 - tz, 16 - ty, 16 - fz, 16 - fy]; break;
    case "up": uv = [fx, fz, tx, tz]; break;
    case "down": uv = [fx, 16 - tz, tx, 16 - fz]; break;
    default: uv = [0, 0, 16, 16];
  }
  return scaleUv(uv, width, height);
}

function pngSize(data: Buffer): { width: number; height: number } {
  const signatureOk =
    data.length >= 24 && data.readUInt32BE(0) === 0x89504e47 && data.readUInt32BE(4) === 0x0d0a1a0a;
  if (!signatureOk) return { width: 16, height: 16 };
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

async function exists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

function rel(root: string, path: string): string {
  return path.slice(root.length + 1).replaceAll(sep, "/");
}