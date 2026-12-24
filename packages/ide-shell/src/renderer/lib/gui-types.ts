/**
 * Модель документа GUI-студии: холст, фон, сетка слотов, слои и растр.
 *
 * Дизайн хранится как обычные данные (JSON) — его же отдаём нейросети
 * и кладём в ZIP. Пиксельный слой (то, что нарисовано кистью) лежит
 * отдельно как RGBA-массив: так рисование не дёргает React на каждый
 * пиксель, а при экспорте превращается в PNG.
 */
import { itemDataUrl, itemLabel } from "./gui-items.js";

export type GuiBackgroundStyle = "chest" | "dark" | "light" | "custom" | "transparent" | "image";

export type GuiBackground = {
  style: GuiBackgroundStyle;
  color: string;
  imageSrc?: string | null;
};

export type GuiSlots = {
  enabled: boolean;
  cols: number;
  rows: number;
  originX: number;
  originY: number;
  pitch: number;
};

export type GuiElementType = "text" | "shape" | "image" | "item";

export type GuiElement = {
  id: string;
  type: GuiElementType;
  /** Название слоя в панели слоёв. */
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
  locked: boolean;
  opacity: number;
  /** Текст (может содержать цветовые коды Minecraft через &). */
  text?: string;
  fontSize?: number;
  color?: string;
  shadow?: boolean;
  bold?: boolean;
  align?: "left" | "center" | "right";
  /** Заливка и рамка фигуры. */
  fill?: string;
  fillAlpha?: number;
  border?: string;
  borderWidth?: number;
  /** Картинка: data: URL и исходное имя файла. */
  src?: string;
  fileName?: string;
  /** Предмет: имя Material из Bukkit и подпись в меню. */
  itemId?: string;
  label?: string;
};

export type GuiDesign = {
  name: string;
  title: string;
  width: number;
  height: number;
  background: GuiBackground;
  slots: GuiSlots;
  /** Слои в порядке отрисовки: первый — самый нижний. */
  elements: GuiElement[];
};

export type GuiRaster = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

export type GuiTemplateId = "server-menu" | "chest6" | "chest3" | "dark6" | "empty";

export const GUI_TEMPLATES: Array<{ id: GuiTemplateId; label: string; hint: string }> = [
  { id: "server-menu", label: "Серверное меню", hint: "Тёмное меню 9×6 с готовыми кнопками" },
  { id: "chest6", label: "Сундук 9×6", hint: "Классический сундук, 54 слота" },
  { id: "chest3", label: "Сундук 9×3", hint: "Классическое меню, 27 слотов" },
  { id: "dark6", label: "Тёмная панель 9×6", hint: "Пустая тёмная сетка" },
  { id: "empty", label: "Свободный холст", hint: "Без сетки слотов — для произвольной отрисовки" },
];

/** Размеры холста, которые предлагает панель «Холст». */
export const CANVAS_PRESETS: Array<{ width: number; height: number; label: string }> = [
  { width: 176, height: 222, label: "176 × 222 (сундук 9×6)" },
  { width: 176, height: 166, label: "176 × 166 (сундук 9×3)" },
  { width: 256, height: 256, label: "256 × 256" },
  { width: 320, height: 240, label: "320 × 240" },
  { width: 256, height: 160, label: "256 × 160" },
  { width: 128, height: 128, label: "128 × 128" },
];

/** Палитра Minecraft для быстрого выбора цвета. */
export const MC_PALETTE: Array<{ code: string; hex: string; label: string }> = [
  { code: "0", hex: "#000000", label: "Чёрный" },
  { code: "1", hex: "#0000AA", label: "Тёмно-синий" },
  { code: "2", hex: "#00AA00", label: "Тёмно-зелёный" },
  { code: "3", hex: "#00AAAA", label: "Тёмно-бирюзовый" },
  { code: "4", hex: "#AA0000", label: "Тёмно-красный" },
  { code: "5", hex: "#AA00AA", label: "Тёмно-фиолетовый" },
  { code: "6", hex: "#FFAA00", label: "Золотой" },
  { code: "7", hex: "#AAAAAA", label: "Серый" },
  { code: "8", hex: "#555555", label: "Тёмно-серый" },
  { code: "9", hex: "#5555FF", label: "Синий" },
  { code: "a", hex: "#55FF55", label: "Зелёный" },
  { code: "b", hex: "#55FFFF", label: "Бирюзовый" },
  { code: "c", hex: "#FF5555", label: "Красный" },
  { code: "d", hex: "#FF55FF", label: "Розовый" },
  { code: "e", hex: "#FFFF55", label: "Жёлтый" },
  { code: "f", hex: "#FFFFFF", label: "Белый" },
];

let idCounter = 0;

export function newElementId(): string {
  idCounter += 1;
  return `el-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function emptyRaster(width: number, height: number): GuiRaster {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** Копия растра с сохранением пересекающейся области при смене размера. */
export function resizeRaster(source: GuiRaster, width: number, height: number): GuiRaster {
  const next = emptyRaster(width, height);
  const copyW = Math.min(source.width, width);
  const copyH = Math.min(source.height, height);
  for (let y = 0; y < copyH; y++) {
    for (let x = 0; x < copyW; x++) {
      const from = (y * source.width + x) * 4;
      const to = (y * width + x) * 4;
      next.data[to] = source.data[from]!;
      next.data[to + 1] = source.data[from + 1]!;
      next.data[to + 2] = source.data[from + 2]!;
      next.data[to + 3] = source.data[from + 3]!;
    }
  }
  return next;
}

export function cloneDesign(design: GuiDesign): GuiDesign {
  return {
    ...design,
    background: { ...design.background },
    slots: { ...design.slots },
    elements: design.elements.map((element) => ({ ...element })),
  };
}

export function uniqueElementName(elements: GuiElement[], base: string): string {
  const names = new Set(elements.map((element) => element.name));
  if (!names.has(base)) return base;
  let index = 2;
  while (names.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

export function newTextElement(
  x: number,
  y: number,
  color: string,
  overrides: Partial<GuiElement> = {},
): GuiElement {
  return {
    id: newElementId(),
    type: "text",
    name: "Текст",
    x: Math.round(x),
    y: Math.round(y),
    w: 120,
    h: 12,
    visible: true,
    locked: false,
    opacity: 1,
    text: "Текст",
    fontSize: 8,
    color,
    shadow: true,
    bold: false,
    align: "left",
    ...overrides,
  };
}

export function newShapeElement(
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  overrides: Partial<GuiElement> = {},
): GuiElement {
  return {
    id: newElementId(),
    type: "shape",
    name: "Фигура",
    x: Math.round(x),
    y: Math.round(y),
    w: Math.max(1, Math.round(w)),
    h: Math.max(1, Math.round(h)),
    visible: true,
    locked: false,
    opacity: 1,
    fill,
    fillAlpha: 1,
    border: "#000000",
    borderWidth: 0,
    ...overrides,
  };
}

export function newImageElement(
  x: number,
  y: number,
  w: number,
  h: number,
  src: string,
  fileName: string,
  overrides: Partial<GuiElement> = {},
): GuiElement {
  return {
    id: newElementId(),
    type: "image",
    name: "Картинка",
    x: Math.round(x),
    y: Math.round(y),
    w: Math.max(1, Math.round(w)),
    h: Math.max(1, Math.round(h)),
    visible: true,
    locked: false,
    opacity: 1,
    src,
    fileName,
    ...overrides,
  };
}

export function newItemElement(
  itemId: string,
  x: number,
  y: number,
  overrides: Partial<GuiElement> = {},
): GuiElement {
  return {
    id: newElementId(),
    type: "item",
    name: itemLabel(itemId),
    x: Math.round(x),
    y: Math.round(y),
    w: 16,
    h: 16,
    visible: true,
    locked: false,
    opacity: 1,
    itemId,
    label: itemLabel(itemId),
    ...overrides,
  };
}

/** Центр слота в координатах холста. */
export function slotCenter(design: GuiDesign, col: number, row: number): { x: number; y: number } {
  const { originX, originY, pitch } = design.slots;
  return {
    x: originX + col * pitch + pitch / 2,
    y: originY + row * pitch + pitch / 2,
  };
}

export type GuiSlotRef = { col: number; row: number; index: number };

/** Слот сетки, в котором находится центр элемента (или null). */
export function slotOfElement(design: GuiDesign, element: GuiElement): GuiSlotRef | null {
  if (!design.slots.enabled) return null;
  const { cols, rows, originX, originY, pitch } = design.slots;
  const cx = element.x + element.w / 2;
  const cy = element.y + element.h / 2;
  const col = Math.floor((cx - originX) / pitch);
  const row = Math.floor((cy - originY) / pitch);
  if (col < 0 || col >= cols || row < 0 || row >= rows) return null;
  return { col, row, index: row * 9 + col };
}

/**
 * Точка привязки: если элемент небольшой (предмет, иконка, подпись), его
 * центр притягивается к центру ближайшего слота, когда курсор рядом.
 */
export function snapElementPosition(design: GuiDesign, element: GuiElement): { x: number; y: number } {
  if (!design.slots.enabled) return { x: element.x, y: element.y };
  if (element.w > 24 || element.h > 24) return { x: element.x, y: element.y };
  const { cols, rows, originX, originY, pitch } = design.slots;
  const cx = element.x + element.w / 2;
  const cy = element.y + element.h / 2;
  const col = Math.round((cx - originX - pitch / 2) / pitch);
  const row = Math.round((cy - originY - pitch / 2) / pitch);
  if (col < 0 || col >= cols || row < 0 || row >= rows) return { x: element.x, y: element.y };
  const target = slotCenter(design, col, row);
  if (Math.abs(cx - target.x) > 8 || Math.abs(cy - target.y) > 8) {
    return { x: element.x, y: element.y };
  }
  return {
    x: Math.round(target.x - element.w / 2),
    y: Math.round(target.y - element.h / 2),
  };
}

/** Заголовок меню: верхний текстовый слой над сеткой слотов. */
export function findTitleElement(design: GuiDesign): GuiElement | null {
  const candidates = design.elements.filter((element) => {
    if (element.type !== "text" || !element.visible) return false;
    if (!design.slots.enabled) return element.y < design.height * 0.25;
    return element.y + element.h / 2 < design.slots.originY;
  });
  if (candidates.length === 0) return null;
  return candidates.reduce((best, item) => {
    const bestSize = best.fontSize ?? 8;
    const itemSize = item.fontSize ?? 8;
    if (itemSize !== bestSize) return itemSize > bestSize ? item : best;
    return item.y < best.y ? item : best;
  });
}

function baseDesign(overrides: Partial<GuiDesign>): GuiDesign {
  return {
    name: "menu",
    title: "Меню",
    width: 176,
    height: 222,
    background: { style: "chest", color: "#c6c6c6" },
    slots: { enabled: true, cols: 9, rows: 6, originX: 8, originY: 18, pitch: 18 },
    elements: [],
    ...overrides,
  };
}

function menuItem(design: GuiDesign, itemId: string, col: number, row: number, label: string): GuiElement {
  const { originX, originY, pitch } = design.slots;
  const left = originX + col * pitch + Math.floor((pitch - 16) / 2);
  const top = originY + row * pitch + Math.floor((pitch - 16) / 2);
  return newItemElement(itemId, left, top, { name: label, label });
}

export function createTemplate(id: GuiTemplateId): { design: GuiDesign; raster: GuiRaster } {
  let design: GuiDesign;
  switch (id) {
    case "chest6":
      design = baseDesign({
        name: "chest-menu",
        title: "Меню",
        width: 176,
        height: 222,
        background: { style: "chest", color: "#c6c6c6" },
        slots: { enabled: true, cols: 9, rows: 6, originX: 8, originY: 18, pitch: 18 },
      });
      break;
    case "chest3":
      design = baseDesign({
        name: "chest-menu",
        title: "Меню",
        width: 176,
        height: 166,
        background: { style: "chest", color: "#c6c6c6" },
        slots: { enabled: true, cols: 9, rows: 3, originX: 8, originY: 18, pitch: 18 },
      });
      break;
    case "dark6":
      design = baseDesign({
        name: "menu",
        title: "Меню",
        width: 176,
        height: 222,
        background: { style: "dark", color: "#1b1b22" },
        slots: { enabled: true, cols: 9, rows: 6, originX: 8, originY: 18, pitch: 18 },
      });
      break;
    case "empty":
      design = baseDesign({
        name: "custom-panel",
        title: "Панель",
        width: 320,
        height: 240,
        background: { style: "dark", color: "#1b1b22" },
        slots: { enabled: false, cols: 9, rows: 6, originX: 8, originY: 18, pitch: 18 },
      });
      break;
    case "server-menu":
    default: {
      design = baseDesign({
        name: "server-menu",
        title: "СЕРВЕРНОЕ МЕНЮ",
        width: 176,
        height: 222,
        background: { style: "dark", color: "#1b1b22" },
        slots: { enabled: true, cols: 9, rows: 6, originX: 8, originY: 18, pitch: 18 },
      });
      design.elements = [
        newTextElement(8, 5, "#ffffff", {
          name: "Заголовок",
          w: 160,
          h: 10,
          text: "СЕРВЕРНОЕ МЕНЮ",
          fontSize: 8,
          bold: true,
          align: "center",
          shadow: true,
        }),
        menuItem(design, "COMPASS", 1, 1, "Играть"),
        menuItem(design, "GOLD_INGOT", 3, 1, "Магазин"),
        menuItem(design, "DIAMOND", 5, 1, "Донат"),
        menuItem(design, "BOOK", 7, 1, "Правила"),
        menuItem(design, "BARRIER", 4, 4, "Выход"),
      ];
      break;
    }
  }
  return { design, raster: emptyRaster(design.width, design.height) };
}

/** Иконка-превью предмета для списков (data: URL). */
export function itemPreview(itemId: string): string {
  return itemDataUrl(itemId);
}
