/**
 * GUI-студия: отдельная вкладка для рисования интерфейсов Minecraft.
 *
 * Внутри — холст в стиле сундука/панели, пиксельный слой (карандаш,
 * ластик, заливка, линия, прямоугольник, эллипс, пипетка), слои
 * (текст, фигуры, картинки, предметы), копирование/вставка, отмена,
 * шаблоны и экспорт: промпт для нейросети, Java-код, JSON-схема и ZIP.
 */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useIdeStore } from "../store.js";
import { call } from "../lib/bridge.js";
import {
  GUI_ITEMS,
  applyRealItemTextures,
  hasItemIcon,
  itemDataUrl,
  itemLabel,
  loadCachedRealTextures,
  onItemTexturesChange,
  type GuiItemDef,
} from "../lib/gui-items.js";

const VANILLA_ITEMS = GUI_ITEMS.filter((item) => !item.custom);
const ECONOMY_ITEMS = GUI_ITEMS.filter((item) => item.custom);
import {
  CANVAS_PRESETS,
  GUI_TEMPLATES,
  MC_PALETTE,
  cloneDesign,
  createTemplate,
  emptyRaster,
  newElementId,
  newImageElement,
  newItemElement,
  newShapeElement,
  newTextElement,
  resizeRaster,
  slotOfElement,
  snapElementPosition,
  uniqueElementName,
  type GuiBackgroundStyle,
  type GuiDesign,
  type GuiElement,
  type GuiElementType,
  type GuiRaster,
  type GuiSlots,
  type GuiTemplateId,
} from "../lib/gui-types.js";
import {
  drawDesign,
  drawSingleElement,
  rasterFromPng,
  rasterToPng,
  type ImageMap,
} from "../lib/gui-render.js";
import { GuiExportDialog, type GuiExportTab } from "./GuiExportDialog.js";

const STORAGE_KEY = "mc-ide.guiStudio.v1";
const ZOOM_MIN = 1;
const ZOOM_MAX = 8;

type Tool = "select" | "pencil" | "eraser" | "fill" | "line" | "rect" | "ellipse" | "picker" | "text" | "item";
type Rgba = [number, number, number, number];
type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

type Snapshot = { design: GuiDesign; raster: GuiRaster };

type Drag =
  | {
      kind: "move";
      id: string;
      startFx: number;
      startFy: number;
      origX: number;
      origY: number;
      before: Snapshot;
      started: boolean;
    }
  | {
      kind: "resize";
      id: string;
      handle: Handle;
      startFx: number;
      startFy: number;
      orig: { x: number; y: number; w: number; h: number };
      before: Snapshot;
      started: boolean;
    }
  | { kind: "stroke"; lastX: number; lastY: number; eraser: boolean }
  | {
      kind: "shape";
      tool: "line" | "rect" | "ellipse";
      startX: number;
      startY: number;
      base: Uint8ClampedArray;
    };

const TOOLS: Array<{ id: Tool; label: string; short: string; hotkey: string; icon: string }> = [
  { id: "select", label: "Выделение и перемещение", short: "Выбор", hotkey: "V", icon: "cursor" },
  { id: "pencil", label: "Карандаш", short: "Кисть", hotkey: "B", icon: "pencil" },
  { id: "eraser", label: "Ластик", short: "Ластик", hotkey: "E", icon: "eraser" },
  { id: "fill", label: "Заливка области", short: "Заливка", hotkey: "G", icon: "fill" },
  { id: "line", label: "Линия", short: "Линия", hotkey: "L", icon: "line" },
  { id: "rect", label: "Прямоугольник", short: "Прямоуг.", hotkey: "R", icon: "rect" },
  { id: "ellipse", label: "Эллипс", short: "Эллипс", hotkey: "O", icon: "ellipse" },
  { id: "picker", label: "Пипетка — взять цвет с холста", short: "Пипетка", hotkey: "I", icon: "picker" },
  { id: "text", label: "Текст", short: "Текст", hotkey: "T", icon: "text" },
  { id: "item", label: "Предмет из библиотеки", short: "Предмет", hotkey: "—", icon: "item" },
];

const TOOL_HINTS: Record<Tool, string> = {
  select: "Выделение: тяните слой, чтобы переместить; маркеры по углам — размер. Ctrl+C / Ctrl+V — копировать и вставить.",
  pencil: "Карандаш: рисуйте по пиксельному слою. Клавиши [ и ] меняют размер кисти.",
  eraser: "Ластик: стирает пиксели до прозрачности.",
  fill: "Заливка: кликните по области одного цвета.",
  line: "Линия: потяните от начала до конца.",
  rect: "Прямоугольник: потяните по диагонали. Заливка переключается слева.",
  ellipse: "Эллипс: потяните по диагонали. Заливка переключается слева.",
  picker: "Пипетка: кликните по цвету на холсте, чтобы взять его в кисть.",
  text: "Текст: кликните по холсту, чтобы добавить надпись. Текст правится справа.",
  item: "Предмет: выберите иконку слева и кликните по слоту — предмет встанет ровно в ячейку.",
};

const TYPE_LABELS: Record<GuiElementType, string> = {
  text: "Текст",
  shape: "Фигура",
  image: "Картинка",
  item: "Предмет",
};

const TYPE_GLYPHS: Record<GuiElementType, string> = {
  text: "T",
  shape: "▭",
  image: "▣",
  item: "✦",
};

const BACKGROUND_STYLE_LABELS: Record<GuiBackgroundStyle, string> = {
  chest: "Классический сундук",
  dark: "Тёмная панель",
  light: "Светлая панель",
  custom: "Свой цвет",
  transparent: "Прозрачный",
  image: "Картинка",
};

const HANDLES: Array<[Handle, number, number]> = [
  ["nw", 0, 0],
  ["n", 0.5, 0],
  ["ne", 1, 0],
  ["e", 1, 0.5],
  ["se", 1, 1],
  ["s", 0.5, 1],
  ["sw", 0, 1],
  ["w", 0, 0.5],
];

/** Сессия в памяти: возвращаясь в студию, пользователь видит свой черновик. */
let session: { design: GuiDesign; raster: GuiRaster; templateId: string } | null = null;

type InitialDoc = { design: GuiDesign; raster: GuiRaster; rasterPng?: string; templateId: string };

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function normalizeLoadedDesign(raw: any): GuiDesign | null {
  if (!raw || typeof raw !== "object") return null;
  const width = Number(raw.width);
  const height = Number(raw.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 16 || height < 16) return null;
  const style = raw.background?.style;
  const elements: GuiElement[] = Array.isArray(raw.elements)
    ? raw.elements
        .filter(
          (item: any) =>
            item &&
            typeof item.id === "string" &&
            ["text", "shape", "image", "item"].includes(item.type),
        )
        .map((item: any) => ({
          ...item,
          id: String(item.id),
          type: item.type as GuiElementType,
          name: typeof item.name === "string" ? item.name : "Слой",
          x: Math.round(Number(item.x) || 0),
          y: Math.round(Number(item.y) || 0),
          w: Math.max(1, Math.round(Number(item.w) || 16)),
          h: Math.max(1, Math.round(Number(item.h) || 16)),
          visible: item.visible !== false,
          locked: item.locked === true,
          opacity: typeof item.opacity === "number" ? Math.max(0, Math.min(1, item.opacity)) : 1,
        }))
    : [];
  return {
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name : "menu",
    title: typeof raw.title === "string" ? raw.title : "Меню",
    width: Math.round(width),
    height: Math.round(height),
    background: {
      style: (["chest", "dark", "light", "custom", "transparent", "image"] as string[]).includes(style)
        ? (style as GuiBackgroundStyle)
        : "dark",
      color: typeof raw.background?.color === "string" ? raw.background.color : "#1b1b22",
      imageSrc: typeof raw.background?.imageSrc === "string" ? raw.background.imageSrc : null,
    },
    slots: {
      enabled: raw.slots?.enabled !== false,
      cols: 9,
      rows: clampInt(raw.slots?.rows, 1, 6, 6),
      originX: clampInt(raw.slots?.originX, -64, 512, 8),
      originY: clampInt(raw.slots?.originY, -64, 512, 18),
      pitch: clampInt(raw.slots?.pitch, 8, 48, 18),
    },
    elements,
  };
}

function loadInitialDoc(): InitialDoc {
  if (session) {
    return {
      design: cloneDesign(session.design),
      raster: {
        width: session.raster.width,
        height: session.raster.height,
        data: new Uint8ClampedArray(session.raster.data),
      },
      templateId: session.templateId,
    };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const design = normalizeLoadedDesign(parsed?.design);
      if (design) {
        const templateId =
          typeof parsed?.templateId === "string" &&
          GUI_TEMPLATES.some((item) => item.id === parsed.templateId)
            ? (parsed.templateId as string)
            : "chest6";
        return {
          design,
          raster: emptyRaster(design.width, design.height),
          rasterPng: typeof parsed?.rasterPng === "string" ? parsed.rasterPng : undefined,
          templateId,
        };
      }
    }
  } catch {
    // Повреждённый черновик не должен ломать студию — начнём с шаблона.
  }
  const template = createTemplate("server-menu");
  return { design: template.design, raster: template.raster, templateId: "server-menu" };
}

/* --- Пиксельные операции -------------------------------------------------- */

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function parseColor(hex: string, alpha = 255): Rgba {
  let value = (hex || "#000000").replace("#", "").trim();
  if (value.length === 3) {
    value = value
      .split("")
      .map((ch) => ch + ch)
      .join("");
  }
  const num = Number.parseInt(value.slice(0, 6), 16);
  if (!Number.isFinite(num)) return [0, 0, 0, alpha];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255, alpha];
}

function rgbToHex(r: number, g: number, b: number): string {
  const part = (value: number) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

function setPixel(raster: GuiRaster, x: number, y: number, rgba: Rgba): void {
  if (x < 0 || y < 0 || x >= raster.width || y >= raster.height) return;
  const index = (y * raster.width + x) * 4;
  raster.data[index] = rgba[0];
  raster.data[index + 1] = rgba[1];
  raster.data[index + 2] = rgba[2];
  raster.data[index + 3] = rgba[3];
}

function paintBrush(raster: GuiRaster, cx: number, cy: number, brush: number, rgba: Rgba): void {
  const offset = Math.floor((brush - 1) / 2);
  for (let dy = 0; dy < brush; dy++) {
    for (let dx = 0; dx < brush; dx++) {
      setPixel(raster, cx - offset + dx, cy - offset + dy, rgba);
    }
  }
}

function bresenham(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  plot: (x: number, y: number) => void,
): void {
  let x = x0;
  let y = y0;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    plot(x, y);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

function floodFill(raster: GuiRaster, x: number, y: number, rgba: Rgba): void {
  if (x < 0 || y < 0 || x >= raster.width || y >= raster.height) return;
  const { width, height, data } = raster;
  const start = (y * width + x) * 4;
  const target: Rgba = [data[start]!, data[start + 1]!, data[start + 2]!, data[start + 3]!];
  if (target[0] === rgba[0] && target[1] === rgba[1] && target[2] === rgba[2] && target[3] === rgba[3]) {
    return;
  }
  const matches = (index: number) =>
    data[index] === target[0] &&
    data[index + 1] === target[1] &&
    data[index + 2] === target[2] &&
    data[index + 3] === target[3];
  const stack: number[] = [x, y];
  while (stack.length > 0) {
    const py = stack.pop()!;
    const px = stack.pop()!;
    if (px < 0 || py < 0 || px >= width || py >= height) continue;
    const index = (py * width + px) * 4;
    if (!matches(index)) continue;
    data[index] = rgba[0];
    data[index + 1] = rgba[1];
    data[index + 2] = rgba[2];
    data[index + 3] = rgba[3];
    stack.push(px + 1, py, px - 1, py, px, py + 1, px, py - 1);
  }
}

function drawRectRaster(
  raster: GuiRaster,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba: Rgba,
  filled: boolean,
  thickness: number,
): void {
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  if (filled) {
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) setPixel(raster, x, y, rgba);
    }
    return;
  }
  const t = Math.max(1, Math.min(thickness, Math.floor((right - left + 1) / 2) || 1, Math.floor((bottom - top + 1) / 2) || 1));
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (x - left < t || right - x < t || y - top < t || bottom - y < t) {
        setPixel(raster, x, y, rgba);
      }
    }
  }
}

function drawEllipseRaster(
  raster: GuiRaster,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba: Rgba,
  filled: boolean,
  thickness: number,
): void {
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  const cx = (left + right + 1) / 2;
  const cy = (top + bottom + 1) / 2;
  const rx = Math.max(0.5, (right - left + 1) / 2);
  const ry = Math.max(0.5, (bottom - top + 1) / 2);
  const innerRx = rx - Math.max(1, thickness);
  const innerRy = ry - Math.max(1, thickness);
  const hasInner = innerRx > 0.3 && innerRy > 0.3;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const nx = (x + 0.5 - cx) / rx;
      const ny = (y + 0.5 - cy) / ry;
      if (nx * nx + ny * ny > 1) continue;
      if (filled) {
        setPixel(raster, x, y, rgba);
        continue;
      }
      let insideInner = false;
      if (hasInner) {
        const ix = (x + 0.5 - cx) / innerRx;
        const iy = (y + 0.5 - cy) / innerRy;
        insideInner = ix * ix + iy * iy <= 1;
      }
      if (!insideInner) setPixel(raster, x, y, rgba);
    }
  }
}

function drawShapePreview(
  raster: GuiRaster,
  drag: Extract<Drag, { kind: "shape" }>,
  curX: number,
  curY: number,
  color: string,
  brush: number,
  filled: boolean,
): void {
  raster.data.set(drag.base);
  const rgba = parseColor(color);
  const x0 = clamp(drag.startX, 0, raster.width - 1);
  const y0 = clamp(drag.startY, 0, raster.height - 1);
  const x1 = clamp(curX, 0, raster.width - 1);
  const y1 = clamp(curY, 0, raster.height - 1);
  if (drag.tool === "line") {
    bresenham(x0, y0, x1, y1, (x, y) => paintBrush(raster, x, y, brush, rgba));
  } else if (drag.tool === "rect") {
    drawRectRaster(raster, x0, y0, x1, y1, rgba, filled, brush);
  } else {
    drawEllipseRaster(raster, x0, y0, x1, y1, rgba, filled, brush);
  }
}

function handlePoints(box: { x: number; y: number; w: number; h: number }): Array<{ handle: Handle; x: number; y: number }> {
  return HANDLES.map(([handle, fx, fy]) => ({
    handle,
    x: box.x + box.w * fx,
    y: box.y + box.h * fy,
  }));
}

function hitHandle(box: { x: number; y: number; w: number; h: number }, fx: number, fy: number, zoom: number): Handle | null {
  const tolerance = 7 / zoom;
  for (const point of handlePoints(box)) {
    if (Math.abs(point.x - fx) <= tolerance && Math.abs(point.y - fy) <= tolerance) {
      return point.handle;
    }
  }
  return null;
}

function applyResize(
  orig: { x: number; y: number; w: number; h: number },
  handle: Handle,
  dx: number,
  dy: number,
  minSize: number,
): { x: number; y: number; w: number; h: number } {
  const right = orig.x + orig.w;
  const bottom = orig.y + orig.h;
  let nx = orig.x;
  let ny = orig.y;
  let nr = right;
  let nb = bottom;
  if (handle.includes("w")) nx = Math.min(right - minSize, orig.x + dx);
  if (handle.includes("e")) nr = Math.max(orig.x + minSize, right + dx);
  if (handle.includes("n")) ny = Math.min(bottom - minSize, orig.y + dy);
  if (handle.includes("s")) nb = Math.max(orig.y + minSize, bottom + dy);
  nx = Math.round(nx);
  ny = Math.round(ny);
  nr = Math.round(nr);
  nb = Math.round(nb);
  return { x: nx, y: ny, w: Math.max(minSize, nr - nx), h: Math.max(minSize, nb - ny) };
}

function hitTestElement(design: GuiDesign, px: number, py: number): GuiElement | null {
  for (let index = design.elements.length - 1; index >= 0; index--) {
    const element = design.elements[index]!;
    if (!element.visible || element.locked) continue;
    if (px >= element.x && py >= element.y && px <= element.x + element.w && py <= element.y + element.h) {
      return element;
    }
  }
  return null;
}

function itemPlacement(design: GuiDesign, fx: number, fy: number): { x: number; y: number } {
  const { slots } = design;
  if (slots.enabled) {
    const col = Math.floor((fx - slots.originX) / slots.pitch);
    const row = Math.floor((fy - slots.originY) / slots.pitch);
    if (col >= 0 && col < slots.cols && row >= 0 && row < slots.rows) {
      const inset = Math.floor((slots.pitch - 16) / 2);
      return {
        x: slots.originX + col * slots.pitch + inset,
        y: slots.originY + row * slots.pitch + inset,
      };
    }
  }
  return { x: Math.round(fx - 8), y: Math.round(fy - 8) };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Не удалось прочитать файл"));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

/* --- Иконки инструментов -------------------------------------------------- */

function GuiToolIcon({ name }: { name: string }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.3,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (name) {
    case "cursor":
      return (
        <svg {...common}>
          <path d="M4 2.5 12 8l-3.6.8L10 13l-1.8.8-1.6-4.2L4 12Z" />
        </svg>
      );
    case "pencil":
      return (
        <svg {...common}>
          <path d="M3 13l1-3.5L11 2.5l2.5 2.5L6.5 12Z" />
          <path d="M9.5 4l2.5 2.5" />
        </svg>
      );
    case "eraser":
      return (
        <svg {...common}>
          <path d="M3 10.5 8.5 5l4 4L8 13.5H5.5Z" />
          <path d="M2 13.5h8" />
        </svg>
      );
    case "fill":
      return (
        <svg {...common}>
          <path d="M6 3 12 9l-4 4-6-6Z" />
          <path d="M13.5 11c.8.8.8 2 0 2.6-.8-.6-.8-1.8 0-2.6Z" />
        </svg>
      );
    case "line":
      return (
        <svg {...common}>
          <path d="M3.5 12.5 12.5 3.5" />
          <circle cx="3" cy="13" r="1.1" />
          <circle cx="13" cy="3" r="1.1" />
        </svg>
      );
    case "rect":
      return (
        <svg {...common}>
          <rect x="2.5" y="4" width="11" height="8" rx=".5" />
        </svg>
      );
    case "ellipse":
      return (
        <svg {...common}>
          <ellipse cx="8" cy="8" rx="5.5" ry="4" />
        </svg>
      );
    case "picker":
      return (
        <svg {...common}>
          <path d="M10 2.5 13.5 6l-2 2-1-1-5.5 5.5L3 14l-1-2 5.5-5.5-1-1Z" />
        </svg>
      );
    case "text":
      return (
        <svg {...common}>
          <path d="M3 3h10M8 3v10M6 13h4" />
        </svg>
      );
    case "item":
    default:
      return (
        <svg {...common}>
          <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
          <path d="M8 5.5 10.5 8 8 10.5 5.5 8Z" />
        </svg>
      );
  }
}

export function GuiStudio() {
  const showNotice = useIdeStore((state) => state.showNotice);
  const setGuiStudioOpen = useIdeStore((state) => state.setGuiStudioOpen);

  const initialRef = useRef<InitialDoc | null>(null);
  if (!initialRef.current) initialRef.current = loadInitialDoc();

  const [design, setDesign] = useState<GuiDesign>(initialRef.current.design);
  const designRef = useRef(design);
  designRef.current = design;
  const rasterRef = useRef<GuiRaster>(initialRef.current.raster);
  const pendingRasterPngRef = useRef<string | null>(initialRef.current.rasterPng ?? null);
  const [rasterTick, setRasterTick] = useState(0);

  const [tool, setTool] = useState<Tool>("select");
  const [activeItem, setActiveItem] = useState("DIAMOND");
  const [fg, setFg] = useState("#ffffff");
  const [recentColors, setRecentColors] = useState<string[]>([
    "#ffffff",
    "#ffd23f",
    "#55ff55",
    "#55ffff",
    "#ff5555",
    "#000000",
  ]);
  const [brush, setBrush] = useState(1);
  const [shapeFilled, setShapeFilled] = useState(false);
  const [snap, setSnap] = useState(true);
  const [showPixelGrid, setShowPixelGrid] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(3);
  const [templateId, setTemplateId] = useState(initialRef.current.templateId);
  const [focusTextToken, setFocusTextToken] = useState(0);
  const [exportTab, setExportTab] = useState<GuiExportTab | null>(null);
  const [, setHistoryTick] = useState(0);
  const [imagesRev, setImagesRev] = useState(0);
  /** Откуда взяты текстуры предметов: Minecraft, ресурспак или встроенные иконки. */
  const [textureLabel, setTextureLabel] = useState("поиск текстур Minecraft…");
  const [packPath, setPackPath] = useState<string | null>(() => {
    try {
      return localStorage.getItem("mc-ide.guiItemPackPath");
    } catch {
      return null;
    }
  });
  const requestedTexturesRef = useRef<Set<string>>(new Set());

  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const addImageInputRef = useRef<HTMLInputElement | null>(null);
  const bgImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImageInputRef = useRef<HTMLInputElement | null>(null);
  const historyRef = useRef<Snapshot[]>([]);
  const futureRef = useRef<Snapshot[]>([]);
  const pendingSnapshotRef = useRef<Snapshot | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const clipboardRef = useRef<GuiElement[]>([]);
  const pasteCountRef = useRef(0);
  const imageCacheRef = useRef<ImageMap>(new Map());
  const loadingImagesRef = useRef<Set<string>>(new Set());

  const selectedElement = design.elements.find((element) => element.id === selectedId) ?? null;
  const presetValue = CANVAS_PRESETS.some(
    (preset) => preset.width === design.width && preset.height === design.height,
  )
    ? `${design.width}x${design.height}`
    : "custom";

  /* --- История и снимки --------------------------------------------------- */

  const snapshot = (): Snapshot => ({
    design: cloneDesign(designRef.current),
    raster: {
      width: rasterRef.current.width,
      height: rasterRef.current.height,
      data: new Uint8ClampedArray(rasterRef.current.data),
    },
  });

  const pushSnapshot = (snap: Snapshot) => {
    const history = historyRef.current;
    history.push(snap);
    if (history.length > 80) history.shift();
    futureRef.current = [];
    setHistoryTick((tick) => tick + 1);
  };

  const pushHistory = () => pushSnapshot(snapshot());

  const restoreSnapshot = (snap: Snapshot) => {
    rasterRef.current = {
      width: snap.raster.width,
      height: snap.raster.height,
      data: new Uint8ClampedArray(snap.raster.data),
    };
    setDesign(cloneDesign(snap.design));
    setRasterTick((tick) => tick + 1);
    setHistoryTick((tick) => tick + 1);
  };

  const undo = () => {
    const previous = historyRef.current.pop();
    if (!previous) return;
    futureRef.current.push(snapshot());
    restoreSnapshot(previous);
  };

  const redo = () => {
    const next = futureRef.current.pop();
    if (!next) return;
    historyRef.current.push(snapshot());
    restoreSnapshot(next);
  };

  /** Запомнить состояние перед серией правок в одном поле ввода. */
  const beginEdit = () => {
    pendingSnapshotRef.current = snapshot();
  };

  const commitPending = () => {
    const pending = pendingSnapshotRef.current;
    if (!pending) return;
    pendingSnapshotRef.current = null;
    pushSnapshot(pending);
  };

  /* --- Правки документа --------------------------------------------------- */

  const editDesign = (patch: Partial<GuiDesign>) => {
    commitPending();
    setDesign((previous) => ({ ...previous, ...patch }));
  };

  const updateElementRaw = (id: string, patch: Partial<GuiElement>) => {
    setDesign((previous) => ({
      ...previous,
      elements: previous.elements.map((element) =>
        element.id === id ? { ...element, ...patch } : element,
      ),
    }));
  };

  const editElement = (id: string, patch: Partial<GuiElement>) => {
    commitPending();
    updateElementRaw(id, patch);
  };

  const changeElement = (id: string, patch: Partial<GuiElement>) => {
    pushHistory();
    updateElementRaw(id, patch);
  };

  const editElementNumber = (id: string, field: "x" | "y" | "w" | "h", raw: string, min = -4096) => {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    const rounded = Math.round(value);
    const clamped = field === "w" || field === "h" ? Math.max(1, rounded) : Math.max(min, rounded);
    commitPending();
    updateElementRaw(id, { [field]: clamped });
  };

  const addElement = (element: GuiElement) => {
    pushHistory();
    setDesign((previous) => ({ ...previous, elements: [...previous.elements, element] }));
    setSelectedId(element.id);
  };

  const changeCanvasSize = (rawWidth: number, rawHeight: number, withHistory = true) => {
    const width = clampInt(rawWidth, 32, 1024, designRef.current.width);
    const height = clampInt(rawHeight, 32, 1024, designRef.current.height);
    if (width === designRef.current.width && height === designRef.current.height) return;
    if (withHistory) pushHistory();
    rasterRef.current = resizeRaster(rasterRef.current, width, height);
    setDesign((previous) => ({ ...previous, width, height }));
    setRasterTick((tick) => tick + 1);
  };

  const changeSlots = (patch: Partial<GuiSlots>) => {
    if (patch.enabled !== undefined || patch.rows !== undefined) pushHistory();
    else commitPending();
    setDesign((previous) => ({ ...previous, slots: { ...previous.slots, ...patch } }));
  };

  const applyTemplate = (id: GuiTemplateId) => {
    pushHistory();
    const template = createTemplate(id);
    rasterRef.current = template.raster;
    setDesign(template.design);
    setSelectedId(null);
    setTemplateId(id);
    setRasterTick((tick) => tick + 1);
    showNotice("info", `Шаблон «${GUI_TEMPLATES.find((item) => item.id === id)?.label ?? id}» применён. Ctrl+Z — отменить.`);
    window.setTimeout(() => fitZoom(template.design), 0);
  };

  /* --- Масштаб ------------------------------------------------------------ */

  const fitZoom = (target?: GuiDesign) => {
    const element = stageRef.current;
    if (!element) return;
    const current = target ?? designRef.current;
    const availableW = Math.max(120, element.clientWidth - 80);
    const availableH = Math.max(120, element.clientHeight - 80);
    const next = Math.floor(Math.min(availableW / current.width, availableH / current.height));
    setZoom(clamp(next, ZOOM_MIN, ZOOM_MAX));
  };

  const zoomBy = (delta: number) => {
    setZoom((previous) => clamp(previous + delta, ZOOM_MIN, ZOOM_MAX));
  };

  /* --- Цвета -------------------------------------------------------------- */

  const rememberColor = (color: string) => {
    setRecentColors((previous) => [color, ...previous.filter((item) => item !== color)].slice(0, 8));
  };

  const setFgColor = (color: string) => {
    setFg(color);
    rememberColor(color);
  };

  /* --- Картинки ----------------------------------------------------------- */

  const ensureImage = (src: string | null | undefined) => {
    if (!src) return;
    if (imageCacheRef.current.has(src) || loadingImagesRef.current.has(src)) return;
    loadingImagesRef.current.add(src);
    const image = new Image();
    image.onload = () => {
      imageCacheRef.current.set(src, image);
      loadingImagesRef.current.delete(src);
      setImagesRev((version) => version + 1);
    };
    image.onerror = () => {
      loadingImagesRef.current.delete(src);
      setImagesRev((version) => version + 1);
    };
    image.src = src;
  };

  const addImageFile = async (file: File, at?: { x: number; y: number }) => {
    if (!file.type.startsWith("image/")) {
      showNotice("error", `Файл ${file.name} не является картинкой.`);
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const image = await loadImageElement(dataUrl);
      if (!image || image.naturalWidth === 0) {
        showNotice("error", `Не удалось открыть картинку ${file.name}.`);
        return;
      }
      const current = designRef.current;
      const maxW = Math.max(16, Math.round(current.width * 0.5));
      const maxH = Math.max(16, Math.round(current.height * 0.5));
      const scale = Math.min(1, maxW / image.naturalWidth, maxH / image.naturalHeight);
      const width = Math.max(8, Math.round(image.naturalWidth * scale));
      const height = Math.max(8, Math.round(image.naturalHeight * scale));
      const cx = at ? at.x : current.width / 2;
      const cy = at ? at.y : current.height / 2;
      const element = newImageElement(cx - width / 2, cy - height / 2, width, height, dataUrl, file.name, {
        name: uniqueElementName(current.elements, "Картинка"),
        fileName: file.name,
      });
      ensureImage(dataUrl);
      addElement(element);
      setTool("select");
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  const addImageFiles = async (files: FileList | File[], at?: { x: number; y: number }) => {
    for (const file of Array.from(files)) {
      await addImageFile(file, at);
    }
  };

  const setBackgroundImage = async (file: File) => {
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const image = await loadImageElement(dataUrl);
      if (!image) {
        showNotice("error", "Не удалось открыть картинку фона.");
        return;
      }
      ensureImage(dataUrl);
      pushHistory();
      setDesign((previous) => ({
        ...previous,
        background: { ...previous.background, style: "image", imageSrc: dataUrl },
      }));
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  const replaceImage = async (file: File) => {
    const selected = selectedElement;
    if (!selected || selected.type !== "image") return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const image = await loadImageElement(dataUrl);
      if (!image) {
        showNotice("error", "Не удалось открыть картинку.");
        return;
      }
      ensureImage(dataUrl);
      pushHistory();
      updateElementRaw(selected.id, { src: dataUrl, fileName: file.name });
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  /* --- Настоящие текстуры предметов Minecraft ------------------------------ */

  /** Запросить текстуры у главного процесса (клиент .minecraft, кэш Gradle или ресурспак). */
  const resolveTextures = async (pack?: string | null, customNames: string[] = []) => {
    try {
      // Свои иконки («Экономика») не ищем в Minecraft — они всегда рисуются из карт.
      const names = [...VANILLA_ITEMS.map((item) => item.id), ...customNames];
      const result = await call("mcassets:resolve", {
        names,
        packPath: pack ?? undefined,
      });
      const found = result.textures ? Object.keys(result.textures).length : 0;
      if (found > 0) {
        applyRealItemTextures(result.textures);
        setTextureLabel(result.source === "pack" ? `ресурспак: ${result.label}` : result.label);
      } else if (pack) {
        setTextureLabel(`в «${result.label}» текстур не найдено`);
      } else {
        setTextureLabel("встроенные иконки — Minecraft не найден");
      }
    } catch {
      setTextureLabel("встроенные иконки");
    }
  };

  const pickResourcePack = async () => {
    try {
      const picked: string | null = await call("mcassets:pick");
      if (!picked) return;
      try {
        localStorage.setItem("mc-ide.guiItemPackPath", picked);
      } catch {
        // localStorage может быть недоступен — выбор всё равно применится сейчас.
      }
      setPackPath(picked);
      await resolveTextures(picked);
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  const useVanillaTextures = async () => {
    try {
      localStorage.removeItem("mc-ide.guiItemPackPath");
    } catch {
      // ignore
    }
    setPackPath(null);
    await resolveTextures(null);
  };

  /* --- Действия со слоями ------------------------------------------------- */

  const deleteSelected = () => {
    if (!selectedElement) return;
    pushHistory();
    setDesign((previous) => ({
      ...previous,
      elements: previous.elements.filter((element) => element.id !== selectedElement.id),
    }));
    setSelectedId(null);
  };

  const duplicateSelected = () => {
    if (!selectedElement) return;
    const current = designRef.current;
    const copy: GuiElement = {
      ...selectedElement,
      id: newElementId(),
      x: selectedElement.x + 8,
      y: selectedElement.y + 8,
      name: uniqueElementName(current.elements, selectedElement.name),
    };
    addElement(copy);
  };

  const copySelected = () => {
    if (!selectedElement) return;
    clipboardRef.current = [{ ...selectedElement }];
    pasteCountRef.current = 0;
    showNotice("info", `Слой «${selectedElement.name}» скопирован. Ctrl+V — вставить.`);
  };

  const cutSelected = () => {
    if (!selectedElement) return;
    clipboardRef.current = [{ ...selectedElement }];
    pasteCountRef.current = 0;
    deleteSelected();
  };

  const pasteClipboard = () => {
    if (clipboardRef.current.length === 0) return;
    pasteCountRef.current += 1;
    const offset = 8 * pasteCountRef.current;
    const current = designRef.current;
    const copies: GuiElement[] = [];
    for (const source of clipboardRef.current) {
      copies.push({
        ...source,
        id: newElementId(),
        x: source.x + offset,
        y: source.y + offset,
        visible: true,
        locked: false,
        name: uniqueElementName([...current.elements, ...copies], source.name),
      });
    }
    pushHistory();
    setDesign((previous) => ({ ...previous, elements: [...previous.elements, ...copies] }));
    setSelectedId(copies[copies.length - 1]!.id);
  };

  const reorderElement = (id: string, direction: 1 | -1) => {
    const current = designRef.current;
    const index = current.elements.findIndex((element) => element.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= current.elements.length) return;
    pushHistory();
    const next = [...current.elements];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved!);
    setDesign((previous) => ({ ...previous, elements: next }));
  };

  const toggleVisible = (id: string) => {
    const element = designRef.current.elements.find((item) => item.id === id);
    if (!element) return;
    pushHistory();
    updateElementRaw(id, { visible: !element.visible });
  };

  const toggleLocked = (id: string) => {
    const element = designRef.current.elements.find((item) => item.id === id);
    if (!element) return;
    pushHistory();
    updateElementRaw(id, { locked: !element.locked });
  };

  /** Перенести слой в пиксельный рисунок и убрать его из слоёв. */
  const bakeSelected = () => {
    if (!selectedElement) return;
    const current = designRef.current;
    const raster = rasterRef.current;
    if (raster.width !== current.width || raster.height !== current.height) return;
    ensureImage(selectedElement.src);
    const temp = document.createElement("canvas");
    temp.width = current.width;
    temp.height = current.height;
    const ctx = temp.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    drawSingleElement(ctx, { ...selectedElement, visible: true, locked: false }, imageCacheRef.current);
    const layer = ctx.getImageData(0, 0, current.width, current.height);
    pushHistory();
    const target = raster.data;
    const source = layer.data;
    for (let index = 0; index < target.length; index += 4) {
      const sourceAlpha = source[index + 3]! / 255;
      if (sourceAlpha <= 0) continue;
      const targetAlpha = target[index + 3]! / 255;
      const outAlpha = sourceAlpha + targetAlpha * (1 - sourceAlpha);
      if (outAlpha <= 0) continue;
      target[index] = Math.round((source[index]! * sourceAlpha + target[index]! * targetAlpha * (1 - sourceAlpha)) / outAlpha);
      target[index + 1] = Math.round((source[index + 1]! * sourceAlpha + target[index + 1]! * targetAlpha * (1 - sourceAlpha)) / outAlpha);
      target[index + 2] = Math.round((source[index + 2]! * sourceAlpha + target[index + 2]! * targetAlpha * (1 - sourceAlpha)) / outAlpha);
      target[index + 3] = Math.round(outAlpha * 255);
    }
    setRasterTick((tick) => tick + 1);
    setDesign((previous) => ({
      ...previous,
      elements: previous.elements.filter((element) => element.id !== selectedElement.id),
    }));
    setSelectedId(null);
    showNotice("info", "Слой перенесён в пиксельный рисунок.");
  };

  /* --- Указатель на холсте ------------------------------------------------ */

  const nativePoint = (clientX: number, clientY: number) => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const fx = ((clientX - rect.left) / rect.width) * designRef.current.width;
    const fy = ((clientY - rect.top) / rect.height) * designRef.current.height;
    return { fx, fy, x: Math.floor(fx), y: Math.floor(fy) };
  };

  const onCanvasPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Синтетические события могут не иметь указателя — рисование работает и так.
    }
    const point = nativePoint(event.clientX, event.clientY);
    if (!point) return;
    const current = designRef.current;

    if (tool === "select") {
      if (selectedElement && !selectedElement.locked) {
        const handle = hitHandle(selectedElement, point.fx, point.fy, zoom);
        if (handle) {
          dragRef.current = {
            kind: "resize",
            id: selectedElement.id,
            handle,
            startFx: point.fx,
            startFy: point.fy,
            orig: {
              x: selectedElement.x,
              y: selectedElement.y,
              w: selectedElement.w,
              h: selectedElement.h,
            },
            before: snapshot(),
            started: false,
          };
          return;
        }
      }
      const hit = hitTestElement(current, point.fx, point.fy);
      setSelectedId(hit?.id ?? null);
      if (hit) {
        dragRef.current = {
          kind: "move",
          id: hit.id,
          startFx: point.fx,
          startFy: point.fy,
          origX: hit.x,
          origY: hit.y,
          before: snapshot(),
          started: false,
        };
      }
      return;
    }

    if (tool === "text") {
      const element = newTextElement(point.x, point.y, fg, {
        name: uniqueElementName(current.elements, "Текст"),
      });
      addElement(element);
      setTool("select");
      setFocusTextToken((token) => token + 1);
      return;
    }

    if (tool === "item") {
      const position = itemPlacement(current, point.fx, point.fy);
      const element = newItemElement(activeItem, position.x, position.y, {
        name: uniqueElementName(current.elements, itemLabel(activeItem)),
        label: itemLabel(activeItem),
      });
      addElement(element);
      return;
    }

    const canvas = mainCanvasRef.current;
    if (!canvas) return;

    if (tool === "picker") {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const x = clamp(point.x, 0, current.width - 1);
      const y = clamp(point.y, 0, current.height - 1);
      const data = ctx.getImageData(x, y, 1, 1).data;
      if (data[3]! > 0) {
        const color = rgbToHex(data[0]!, data[1]!, data[2]!);
        setFgColor(color);
      }
      return;
    }

    const raster = rasterRef.current;
    if (raster.width !== current.width || raster.height !== current.height) return;

    if (tool === "fill") {
      pushHistory();
      floodFill(raster, clamp(point.x, 0, current.width - 1), clamp(point.y, 0, current.height - 1), parseColor(fg));
      setRasterTick((tick) => tick + 1);
      return;
    }

    if (tool === "pencil" || tool === "eraser") {
      pushHistory();
      const eraser = tool === "eraser";
      paintBrush(raster, point.x, point.y, brush, eraser ? [0, 0, 0, 0] : parseColor(fg));
      setRasterTick((tick) => tick + 1);
      dragRef.current = { kind: "stroke", lastX: point.x, lastY: point.y, eraser };
      return;
    }

    if (tool === "line" || tool === "rect" || tool === "ellipse") {
      pushHistory();
      dragRef.current = {
        kind: "shape",
        tool,
        startX: clamp(point.x, 0, current.width - 1),
        startY: clamp(point.y, 0, current.height - 1),
        base: new Uint8ClampedArray(raster.data),
      };
      drawShapePreview(raster, dragRef.current, point.x, point.y, fg, brush, shapeFilled);
      setRasterTick((tick) => tick + 1);
    }
  };

  const onCanvasPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = nativePoint(event.clientX, event.clientY);
    if (!point) {
      setHoverPos(null);
      return;
    }
    setHoverPos({ x: point.x, y: point.y });
    const drag = dragRef.current;
    const current = designRef.current;

    if (!drag) {
      if (tool === "select") {
        const hit = hitTestElement(current, point.fx, point.fy);
        setHoverId(hit?.id ?? null);
      } else if (hoverId !== null) {
        setHoverId(null);
      }
      return;
    }

    if (drag.kind === "stroke") {
      const raster = rasterRef.current;
      if (raster.width !== current.width || raster.height !== current.height) return;
      const rgba: Rgba = drag.eraser ? [0, 0, 0, 0] : parseColor(fg);
      bresenham(drag.lastX, drag.lastY, point.x, point.y, (x, y) => paintBrush(raster, x, y, brush, rgba));
      drag.lastX = point.x;
      drag.lastY = point.y;
      setRasterTick((tick) => tick + 1);
      return;
    }

    if (drag.kind === "shape") {
      const raster = rasterRef.current;
      if (raster.width !== current.width || raster.height !== current.height) return;
      drawShapePreview(raster, drag, point.x, point.y, fg, brush, shapeFilled);
      setRasterTick((tick) => tick + 1);
      return;
    }

    if (drag.kind === "move") {
      const dx = Math.round(point.fx - drag.startFx);
      const dy = Math.round(point.fy - drag.startFy);
      if (dx === 0 && dy === 0) return;
      const element = current.elements.find((item) => item.id === drag.id);
      if (!element) return;
      if (!drag.started) {
        pushSnapshot(drag.before);
        drag.started = true;
      }
      let x = drag.origX + dx;
      let y = drag.origY + dy;
      if (snap) {
        const snapped = snapElementPosition(current, { ...element, x, y });
        x = snapped.x;
        y = snapped.y;
      }
      updateElementRaw(drag.id, { x, y });
      return;
    }

    if (drag.kind === "resize") {
      const dx = point.fx - drag.startFx;
      const dy = point.fy - drag.startFy;
      if (Math.round(dx) === 0 && Math.round(dy) === 0) return;
      const element = current.elements.find((item) => item.id === drag.id);
      if (!element) return;
      if (!drag.started) {
        pushSnapshot(drag.before);
        drag.started = true;
      }
      updateElementRaw(drag.id, applyResize(drag.orig, drag.handle, dx, dy, 4));
    }
  };

  const onCanvasPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Захват мог не установиться — это не ошибка.
    }
  };

  const onCanvasPointerLeave = () => {
    setHoverPos(null);
    setHoverId(null);
  };

  const onStageDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (Array.from(event.dataTransfer.types).includes("Files")) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
  };

  const onStageDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const files = Array.from(event.dataTransfer.files).filter((file) => file.type.startsWith("image/"));
    if (files.length === 0) return;
    const canvas = mainCanvasRef.current;
    let at: { x: number; y: number } | undefined;
    if (canvas) {
      const point = nativePoint(event.clientX, event.clientY);
      if (point) at = { x: point.x, y: point.y };
    }
    void addImageFiles(files, at);
  };

  /** Перетаскивание картинки из проводника прямо на холст: клик вне слоя снимает выделение. */
  const onStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) setSelectedId(null);
  };

  /* --- Эффекты ------------------------------------------------------------ */

  // Настоящие текстуры Minecraft: сначала кэш из прошлого сеанса (мгновенно),
  // затем свежий запрос в главный процесс; приход картинок перерисовывает холст.
  useEffect(() => {
    loadCachedRealTextures();
    const unsubscribe = onItemTexturesChange(() => setImagesRev((version) => version + 1));
    void resolveTextures(packPath);
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Предметы с Material вне библиотеки: подгружаем их текстуры по мере появления.
  useEffect(() => {
    const missing: string[] = [];
    for (const element of design.elements) {
      if (element.type !== "item" || !element.itemId) continue;
      if (hasItemIcon(element.itemId) || requestedTexturesRef.current.has(element.itemId)) continue;
      requestedTexturesRef.current.add(element.itemId);
      missing.push(element.itemId);
    }
    if (missing.length > 0) void resolveTextures(packPath, missing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [design.elements, packPath]);

  // Догрузка пиксельного слоя из черновика (PNG читается асинхронно).
  useEffect(() => {
    const png = pendingRasterPngRef.current;
    if (!png) return;
    pendingRasterPngRef.current = null;
    let cancelled = false;
    void rasterFromPng(png, designRef.current.width, designRef.current.height).then((raster) => {
      if (cancelled || !raster) return;
      rasterRef.current = raster;
      setRasterTick((tick) => tick + 1);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Автосохранение черновика: память + localStorage (если хватает места).
  useEffect(() => {
    session = { design, raster: rasterRef.current, templateId };
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ design, templateId, rasterPng: rasterToPng(rasterRef.current) }),
        );
      } catch {
        // Переполнение localStorage из-за больших картинок не ломает работу:
        // черновик останется в памяти до закрытия приложения.
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [design, rasterTick, templateId]);

  // Картинки слоёв и фона догружаются по мере появления.
  useEffect(() => {
    if (design.background.imageSrc) ensureImage(design.background.imageSrc);
    for (const element of design.elements) {
      if (element.type === "image") ensureImage(element.src);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [design.background.imageSrc, design.elements]);

  // Основной холст: фон + рисунок + видимые слои.
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    if (canvas.width !== design.width) canvas.width = design.width;
    if (canvas.height !== design.height) canvas.height = design.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawDesign(ctx, design, rasterRef.current, imageCacheRef.current);
  }, [design, rasterTick, imagesRev]);

  // Оверлей: рамка выделения, маркеры, курсор кисти.
  useEffect(() => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    const width = design.width * zoom;
    const height = design.height * zoom;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const selected = design.elements.find((element) => element.id === selectedId) ?? null;
    if (selected) {
      const rx = Math.round(selected.x * zoom);
      const ry = Math.round(selected.y * zoom);
      const rw = Math.round(selected.w * zoom);
      const rh = Math.round(selected.h * zoom);
      ctx.save();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#4ea1ff";
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(rx + 0.75, ry + 0.75, Math.max(1, rw - 1.5), Math.max(1, rh - 1.5));
      ctx.restore();
      if (!selected.locked) {
        for (const point of handlePoints(selected)) {
          const hx = Math.round(point.x * zoom);
          const hy = Math.round(point.y * zoom);
          ctx.fillStyle = "#ffffff";
          ctx.strokeStyle = "#2b7de0";
          ctx.lineWidth = 1;
          ctx.fillRect(hx - 3, hy - 3, 7, 7);
          ctx.strokeRect(hx - 3.5, hy - 3.5, 7, 7);
        }
      }
    } else if (hoverId && tool === "select") {
      const hovered = design.elements.find((element) => element.id === hoverId);
      if (hovered) {
        ctx.strokeStyle = "rgba(255,255,255,0.5)";
        ctx.lineWidth = 1;
        ctx.strokeRect(
          Math.round(hovered.x * zoom) + 0.5,
          Math.round(hovered.y * zoom) + 0.5,
          Math.max(1, Math.round(hovered.w * zoom) - 1),
          Math.max(1, Math.round(hovered.h * zoom) - 1),
        );
      }
    }

    // Курсор инструмента: где окажется мазок / фигура / предмет.
    if (hoverPos && !dragRef.current && tool !== "select" && tool !== "text") {
      ctx.save();
      if (tool === "item") {
        ctx.strokeStyle = "rgba(255,255,255,0.85)";
        ctx.lineWidth = 1;
        ctx.strokeRect(hoverPos.x * zoom + 0.5, hoverPos.y * zoom + 0.5, 16 * zoom - 1, 16 * zoom - 1);
      } else {
        const size = tool === "pencil" || tool === "eraser" ? brush : 1;
        const offset = Math.floor((brush - 1) / 2);
        const px = tool === "pencil" || tool === "eraser" ? hoverPos.x - offset : hoverPos.x;
        const py = tool === "pencil" || tool === "eraser" ? hoverPos.y - offset : hoverPos.y;
        ctx.strokeStyle = "rgba(255,255,255,0.9)";
        ctx.lineWidth = 1;
        ctx.strokeRect(px * zoom + 0.5, py * zoom + 0.5, size * zoom - 1, size * zoom - 1);
      }
      ctx.restore();
    }
  }, [design, selectedId, zoom, hoverPos, hoverId, tool, brush, rasterTick]);

  // Стартовый масштаб: холст должен помещаться в окно целиком.
  useEffect(() => {
    const timer = window.setTimeout(() => fitZoom(), 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ctrl + колесо мыши — масштаб (нативный обработчик, чтобы отменить прокрутку).
  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      setZoom((previous) => clamp(previous + (event.deltaY < 0 ? 1 : -1), ZOOM_MIN, ZOOM_MAX));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  // Фокус в поле текста после добавления надписи.
  useEffect(() => {
    if (focusTextToken === 0) return;
    const area = textAreaRef.current;
    if (area) {
      area.focus();
      area.select();
    }
  }, [focusTextToken]);

  // Горячие клавиши.
  useEffect(() => {
    const isEditable = (target: EventTarget | null) => {
      const element = target as HTMLElement | null;
      if (!element) return false;
      const tag = element.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || element.isContentEditable;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (exportTab !== null) return;
      const editable = isEditable(event.target);

      if (event.key === "Escape") {
        if (editable) {
          (event.target as HTMLElement).blur();
          return;
        }
        if (dragRef.current) return;
        if (tool !== "select") {
          setTool("select");
          return;
        }
        setSelectedId(null);
        return;
      }
      if (editable) return;

      const mod = event.ctrlKey || event.metaKey;
      if (mod) {
        const key = event.key.toLowerCase();
        if (key === "z") {
          event.preventDefault();
          if (event.shiftKey) redo();
          else undo();
        } else if (key === "y") {
          event.preventDefault();
          redo();
        } else if (key === "c" && selectedElement) {
          event.preventDefault();
          copySelected();
        } else if (key === "x" && selectedElement) {
          event.preventDefault();
          cutSelected();
        } else if (key === "v" && clipboardRef.current.length > 0) {
          event.preventDefault();
          pasteClipboard();
        } else if (key === "d" && selectedElement) {
          event.preventDefault();
          duplicateSelected();
        } else if (key === "=" || key === "+") {
          event.preventDefault();
          zoomBy(1);
        } else if (key === "-") {
          event.preventDefault();
          zoomBy(-1);
        } else if (key === "0") {
          event.preventDefault();
          fitZoom();
        }
        return;
      }

      if ((event.key === "Delete" || event.key === "Backspace") && selectedElement) {
        event.preventDefault();
        deleteSelected();
        return;
      }

      if (event.key.startsWith("Arrow") && selectedElement && !selectedElement.locked) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        pushHistory();
        updateElementRaw(selectedElement.id, {
          x: selectedElement.x + dx,
          y: selectedElement.y + dy,
        });
        return;
      }

      if (event.altKey) return;
      const key = event.key.toLowerCase();
      const shortcuts: Record<string, Tool> = {
        v: "select",
        b: "pencil",
        e: "eraser",
        g: "fill",
        l: "line",
        r: "rect",
        o: "ellipse",
        i: "picker",
        t: "text",
      };
      if (shortcuts[key]) {
        setTool(shortcuts[key]!);
        return;
      }
      if (key === "[") setBrush((previous) => Math.max(1, previous - 1));
      if (key === "]") setBrush((previous) => Math.min(4, previous + 1));
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  // Вставка картинки из системного буфера обмена (Ctrl+V вне полей ввода).
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (exportTab !== null) return;
      const target = event.target as HTMLElement | null;
      const editable =
        !!target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
        file.type.startsWith("image/"),
      );
      if (files.length > 0 && !editable) {
        event.preventDefault();
        void addImageFiles(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  /* --- Разметка ----------------------------------------------------------- */

  /** Кнопка предмета в палитре: обычные предметы и оригинальные иконки «Экономика». */
  const renderItemButton = (item: GuiItemDef) => (
    <button
      key={item.id}
      className={tool === "item" && activeItem === item.id ? "gui-item-btn active" : "gui-item-btn"}
      title={
        item.custom
          ? `${item.label} — своя иконка, в Java: Material.${item.baseMaterial ?? item.id}`
          : `${item.label} (${item.id}) — текстура Minecraft`
      }
      onClick={() => {
        setActiveItem(item.id);
        setTool("item");
      }}
    >
      <img src={itemDataUrl(item.id)} alt={item.label} draggable={false} />
    </button>
  );

  const cursor =
    tool === "select"
      ? "default"
      : tool === "text"
        ? "text"
        : tool === "item"
          ? "copy"
          : "crosshair";

  const pixelGridStyle: CSSProperties = showPixelGrid
    ? { backgroundSize: `${zoom}px ${zoom}px` }
    : { display: "none" };

  return (
    <div className="gui-studio">
      <div className="gui-topbar">
        <button className="gui-back" onClick={() => setGuiStudioOpen(false)} title="Вернуться в IDE">
          ← Назад
        </button>
        <div className="gui-brand">
          <span className="gui-brand-mark">◈</span>
          <span className="gui-brand-name">GUI-студия</span>
          <span className="gui-brand-sub">конструктор интерфейсов Minecraft</span>
        </div>
        <label className="gui-top-field" title="Готовый шаблон интерфейса">
          <span>Шаблон</span>
          <select value={templateId} onChange={(event) => applyTemplate(event.target.value as GuiTemplateId)}>
            {GUI_TEMPLATES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <div className="gui-top-sep" />
        <div className="gui-history">
          <button onClick={undo} disabled={historyRef.current.length === 0} title="Отменить (Ctrl+Z)">
            ↶
          </button>
          <button onClick={redo} disabled={futureRef.current.length === 0} title="Повторить (Ctrl+Y)">
            ↷
          </button>
        </div>
        <div className="gui-zoom">
          <button onClick={() => zoomBy(-1)} disabled={zoom <= ZOOM_MIN} title="Уменьшить (Ctrl+-)">
            −
          </button>
          <span title="Масштаб холста">×{zoom}</span>
          <button onClick={() => zoomBy(1)} disabled={zoom >= ZOOM_MAX} title="Увеличить (Ctrl+=)">
            +
          </button>
          <button onClick={() => fitZoom()} title="Вписать холст в окно (Ctrl+0)">
            Вписать
          </button>
        </div>
        <div className="gui-top-spacer" />
        <button
          className="gui-export-primary"
          onClick={() => setExportTab("ai")}
          title="Код для нейросети, Java-код, JSON-схема, описание и ZIP-архив"
        >
          ⤓ Экспорт и код
        </button>
      </div>

      <div className="gui-studio-body">
        <aside className="gui-side gui-side-left">
          <div className="gui-side-title">Инструменты</div>
          <div className="gui-tool-grid">
            {TOOLS.map((item) => (
              <button
                key={item.id}
                className={tool === item.id ? "gui-tool active" : "gui-tool"}
                onClick={() => setTool(item.id)}
                title={`${item.label} (${item.hotkey})`}
              >
                <GuiToolIcon name={item.icon} />
                <span>{item.short}</span>
              </button>
            ))}
          </div>
          <button
            className="gui-wide-btn"
            onClick={() => addImageInputRef.current?.click()}
            title="Добавить картинку слоем (PNG, JPG, GIF, WebP). Можно также перетащить файл на холст."
          >
            🖼 Добавить картинку
          </button>
          <input
            ref={addImageInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              const files = event.target.files;
              if (files && files.length > 0) void addImageFiles(files);
              event.target.value = "";
            }}
          />
          <button
            className="gui-wide-btn"
            onClick={() => {
              const current = designRef.current;
              const width = Math.max(8, Math.min(current.width - 16, 96));
              const height = Math.max(8, Math.min(current.height - 16, 48));
              const element = newShapeElement(
                Math.round((current.width - width) / 2),
                Math.round((current.height - height) / 2),
                width,
                height,
                fg,
                {
                  name: uniqueElementName(current.elements, "Фигура"),
                  fill: fg,
                  fillAlpha: 0.6,
                  border: "#ffffff",
                  borderWidth: 1,
                },
              );
              addElement(element);
              setTool("select");
            }}
            title="Добавить прямоугольную фигуру слоем: заливка, рамка и прозрачность настраиваются справа"
          >
            ▭ Добавить фигуру
          </button>

          <div className="gui-side-title">Цвет</div>
          <div className="gui-color-row">
            <input
              type="color"
              className="gui-color-big"
              value={fg}
              onChange={(event) => setFgColor(event.target.value)}
              title="Основной цвет кисти и новых слоёв"
            />
            <span className="gui-color-hex">{fg.toUpperCase()}</span>
          </div>
          <div className="gui-palette">
            {MC_PALETTE.map((color) => (
              <button
                key={color.code}
                className={fg.toLowerCase() === color.hex.toLowerCase() ? "gui-swatch active" : "gui-swatch"}
                style={{ background: color.hex }}
                title={`${color.label} (&${color.code})`}
                onClick={() => setFgColor(color.hex)}
              />
            ))}
          </div>
          <div className="gui-side-subtitle">Недавние</div>
          <div className="gui-palette">
            {recentColors.map((color) => (
              <button
                key={color}
                className="gui-swatch"
                style={{ background: color }}
                title={color}
                onClick={() => setFgColor(color)}
              />
            ))}
          </div>

          <div className="gui-side-title">Кисть и фигуры</div>
          <label className="gui-range-row">
            <span>Размер кисти</span>
            <b>{brush} px</b>
            <input
              type="range"
              min={1}
              max={4}
              step={1}
              value={brush}
              style={{ "--fill": `${((brush - 1) / 3) * 100}%` } as CSSProperties}
              onChange={(event) => setBrush(Number(event.target.value))}
            />
          </label>
          <label className="gui-check">
            <input
              type="checkbox"
              checked={shapeFilled}
              onChange={(event) => setShapeFilled(event.target.checked)}
            />
            Заливать прямоугольник и эллипс
          </label>
          <label className="gui-check">
            <input type="checkbox" checked={snap} onChange={(event) => setSnap(event.target.checked)} />
            Привязка к слотам
          </label>
          <label className="gui-check">
            <input
              type="checkbox"
              checked={showPixelGrid}
              onChange={(event) => setShowPixelGrid(event.target.checked)}
            />
            Сетка пикселей (от ×2)
          </label>

          <div className="gui-side-title">
            Предметы <span className="gui-side-count">{VANILLA_ITEMS.length}</span>
          </div>
          <div className="gui-item-grid">
            {VANILLA_ITEMS.map((item) => renderItemButton(item))}
          </div>

          <div className="gui-side-title gui-side-title-sub">
            Экономика <span className="gui-side-count">{ECONOMY_ITEMS.length}</span>
          </div>
          <div className="gui-item-grid">
            {ECONOMY_ITEMS.map((item) => renderItemButton(item))}
          </div>
          <div className="gui-side-note">
            Оригинальные иконки для экономических меню: монеты, купюры, карта, сейф, магазин, кошелёк.
            В Java-коде подставляется базовый Material (GOLD_NUGGET, PAPER, EMERALD…).
          </div>
          <div
            className="gui-tex-status"
            title="Иконки — настоящие текстуры Minecraft: из клиента .minecraft, кэша Gradle (fabric-loom) или выбранного ресурспака. Если их нет рядом, используются встроенные пиксельные иконки."
          >
            <span className="gui-tex-dot" />
            <span>Текстуры: {textureLabel}</span>
          </div>
          <div className="gui-tex-actions">
            <button
              onClick={() => void pickResourcePack()}
              title="Выбрать ZIP или JAR ресурспака (или клиент Minecraft) с настоящими текстурами"
            >
              Ресурспак…
            </button>
            {packPath && (
              <button
                onClick={() => void useVanillaTextures()}
                title="Вернуться к стандартным текстурам установленного Minecraft"
              >
                Стандарт
              </button>
            )}
            <button
              onClick={() => void resolveTextures(packPath)}
              title="Пересканировать текстуры Minecraft"
            >
              ↻
            </button>
          </div>
          <div className="gui-side-note">
            Выберите предмет и кликните по слоту на холсте — он встанет ровно в ячейку и попадёт в Java-код
            как Material.
          </div>
        </aside>

        <main
          className="gui-stage"
          ref={stageRef}
          onPointerDown={onStagePointerDown}
          onDragOver={onStageDragOver}
          onDrop={onStageDrop}
        >
          <div className="gui-stage-inner">
            <div
              className="gui-canvas-frame"
              style={{ width: design.width * zoom, height: design.height * zoom }}
            >
              <canvas
                ref={mainCanvasRef}
                className="gui-canvas-main"
                width={design.width}
                height={design.height}
                style={{ width: design.width * zoom, height: design.height * zoom, cursor }}
                onPointerDown={onCanvasPointerDown}
                onPointerMove={onCanvasPointerMove}
                onPointerUp={onCanvasPointerUp}
                onPointerCancel={onCanvasPointerUp}
                onPointerLeave={onCanvasPointerLeave}
              />
              <canvas
                ref={overlayRef}
                className="gui-canvas-overlay"
                style={{
                  width: design.width * zoom,
                  height: design.height * zoom,
                  pointerEvents: "none",
                }}
              />
              <div className="gui-pixel-grid" style={pixelGridStyle} />
            </div>
          </div>
        </main>

        <aside className="gui-side gui-side-right">
          <div className="gui-side-title">Холст</div>
          <div className="gui-prop">
            <label className="gui-field">
              <span>Имя интерфейса</span>
              <input
                value={design.name}
                onFocus={beginEdit}
                onChange={(event) => editDesign({ name: event.target.value })}
                spellCheck={false}
              />
            </label>
            <label className="gui-field">
              <span>Заголовок окна</span>
              <input
                value={design.title}
                onFocus={beginEdit}
                onChange={(event) => editDesign({ title: event.target.value })}
              />
            </label>
            <label className="gui-field">
              <span>Размер холста</span>
              <select
                value={presetValue}
                onChange={(event) => {
                  const preset = CANVAS_PRESETS.find(
                    (item) => `${item.width}x${item.height}` === event.target.value,
                  );
                  if (!preset) return;
                  pushHistory();
                  changeCanvasSize(preset.width, preset.height, false);
                }}
              >
                {CANVAS_PRESETS.map((preset) => (
                  <option key={preset.label} value={`${preset.width}x${preset.height}`}>
                    {preset.label}
                  </option>
                ))}
                <option value="custom">Свой размер</option>
              </select>
            </label>
            <div className="gui-field-grid gui-field-grid-2">
              <label className="gui-field">
                <span>Ширина</span>
                <input
                  type="number"
                  min={32}
                  max={1024}
                  value={design.width}
                  onFocus={beginEdit}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (!Number.isFinite(value)) return;
                    commitPending();
                    changeCanvasSize(value, design.height, false);
                  }}
                />
              </label>
              <label className="gui-field">
                <span>Высота</span>
                <input
                  type="number"
                  min={32}
                  max={1024}
                  value={design.height}
                  onFocus={beginEdit}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (!Number.isFinite(value)) return;
                    commitPending();
                    changeCanvasSize(design.width, value, false);
                  }}
                />
              </label>
            </div>
            <label className="gui-field">
              <span>Фон</span>
              <select
                value={design.background.style}
                onChange={(event) => {
                  const style = event.target.value as GuiBackgroundStyle;
                  pushHistory();
                  setDesign((previous) => ({
                    ...previous,
                    background: { ...previous.background, style },
                  }));
                }}
              >
                {(Object.keys(BACKGROUND_STYLE_LABELS) as GuiBackgroundStyle[]).map((style) => (
                  <option key={style} value={style}>
                    {BACKGROUND_STYLE_LABELS[style]}
                  </option>
                ))}
              </select>
            </label>
            {(design.background.style === "custom" ||
              design.background.style === "dark" ||
              design.background.style === "light") && (
              <label className="gui-field gui-field-inline">
                <span>Цвет фона</span>
                <input
                  type="color"
                  value={design.background.color}
                  onFocus={beginEdit}
                  onChange={(event) =>
                    editDesign({ background: { ...design.background, color: event.target.value } })
                  }
                />
              </label>
            )}
            {design.background.style === "image" && (
              <button className="gui-wide-btn" onClick={() => bgImageInputRef.current?.click()}>
                🖼 {design.background.imageSrc ? "Заменить картинку фона" : "Выбрать картинку фона"}
              </button>
            )}
            <input
              ref={bgImageInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void setBackgroundImage(file);
                event.target.value = "";
              }}
            />
            <div className="gui-slots-box">
              <label className="gui-check">
                <input
                  type="checkbox"
                  checked={design.slots.enabled}
                  onChange={(event) => changeSlots({ enabled: event.target.checked })}
                />
                Сетка слотов (сундук)
              </label>
              {design.slots.enabled && (
                <>
                  <div className="gui-field-grid gui-field-grid-3">
                    <label className="gui-field">
                      <span>Рядов</span>
                      <select
                        value={design.slots.rows}
                        onChange={(event) => changeSlots({ rows: Number(event.target.value) })}
                      >
                        {[1, 2, 3, 4, 5, 6].map((rows) => (
                          <option key={rows} value={rows}>
                            {rows}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="gui-field">
                      <span>X</span>
                      <input
                        type="number"
                        value={design.slots.originX}
                        onFocus={beginEdit}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          if (Number.isFinite(value)) {
                            editDesign({ slots: { ...design.slots, originX: Math.round(value) } });
                          }
                        }}
                      />
                    </label>
                    <label className="gui-field">
                      <span>Y</span>
                      <input
                        type="number"
                        value={design.slots.originY}
                        onFocus={beginEdit}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          if (Number.isFinite(value)) {
                            editDesign({ slots: { ...design.slots, originY: Math.round(value) } });
                          }
                        }}
                      />
                    </label>
                  </div>
                  <label className="gui-field">
                    <span>Шаг слота, px</span>
                    <input
                      type="number"
                      min={10}
                      max={32}
                      value={design.slots.pitch}
                      onFocus={beginEdit}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        if (Number.isFinite(value)) {
                          editDesign({
                            slots: { ...design.slots, pitch: clampInt(value, 10, 32, design.slots.pitch) },
                          });
                        }
                      }}
                    />
                  </label>
                </>
              )}
            </div>
          </div>

          <div className="gui-side-title">
            Слой{" "}
            {selectedElement && <span className="gui-layer-type">{TYPE_LABELS[selectedElement.type]}</span>}
          </div>
          {selectedElement ? (
            <div className="gui-prop">
              <label className="gui-field">
                <span>Название слоя</span>
                <input
                  value={selectedElement.name}
                  onFocus={beginEdit}
                  onChange={(event) => editElement(selectedElement.id, { name: event.target.value })}
                />
              </label>
              <div className="gui-field-grid gui-field-grid-4">
                {(["x", "y", "w", "h"] as const).map((field) => (
                  <label key={field} className="gui-field">
                    <span>{field.toUpperCase()}</span>
                    <input
                      type="number"
                      value={selectedElement[field]}
                      onFocus={beginEdit}
                      onChange={(event) =>
                        editElementNumber(selectedElement.id, field, event.target.value)
                      }
                    />
                  </label>
                ))}
              </div>
              <label className="gui-range-row">
                <span>Непрозрачность</span>
                <b>{Math.round(selectedElement.opacity * 100)}%</b>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(selectedElement.opacity * 100)}
                  style={{ "--fill": `${Math.round(selectedElement.opacity * 100)}%` } as CSSProperties}
                  onFocus={beginEdit}
                  onChange={(event) =>
                    editElement(selectedElement.id, { opacity: Number(event.target.value) / 100 })
                  }
                />
              </label>

              {selectedElement.type === "text" && (
                <>
                  <label className="gui-field">
                    <span>Текст (можно коды &amp;a, &amp;l)</span>
                    <textarea
                      ref={textAreaRef}
                      rows={3}
                      value={selectedElement.text ?? ""}
                      onFocus={beginEdit}
                      onChange={(event) => editElement(selectedElement.id, { text: event.target.value })}
                    />
                  </label>
                  <div className="gui-field-grid gui-field-grid-2">
                    <label className="gui-field">
                      <span>Размер шрифта</span>
                      <input
                        type="number"
                        min={4}
                        max={64}
                        value={selectedElement.fontSize ?? 8}
                        onFocus={beginEdit}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          if (!Number.isFinite(value)) return;
                          commitPending();
                          updateElementRaw(selectedElement.id, {
                            fontSize: clampInt(value, 4, 64, selectedElement.fontSize ?? 8),
                          });
                        }}
                      />
                    </label>
                    <label className="gui-field">
                      <span>Цвет</span>
                      <input
                        type="color"
                        value={selectedElement.color ?? "#ffffff"}
                        onFocus={beginEdit}
                        onChange={(event) => editElement(selectedElement.id, { color: event.target.value })}
                      />
                    </label>
                  </div>
                  <div className="gui-field-grid gui-field-grid-2">
                    <label className="gui-field">
                      <span>Выравнивание</span>
                      <select
                        value={selectedElement.align ?? "left"}
                        onChange={(event) =>
                          changeElement(selectedElement.id, {
                            align: event.target.value as "left" | "center" | "right",
                          })
                        }
                      >
                        <option value="left">Слева</option>
                        <option value="center">По центру</option>
                        <option value="right">Справа</option>
                      </select>
                    </label>
                    <div className="gui-checks-col">
                      <label className="gui-check">
                        <input
                          type="checkbox"
                          checked={selectedElement.bold === true}
                          onChange={(event) =>
                            changeElement(selectedElement.id, { bold: event.target.checked })
                          }
                        />
                        Жирный
                      </label>
                      <label className="gui-check">
                        <input
                          type="checkbox"
                          checked={selectedElement.shadow !== false}
                          onChange={(event) =>
                            changeElement(selectedElement.id, { shadow: event.target.checked })
                          }
                        />
                        Тень
                      </label>
                    </div>
                  </div>
                  <div className="gui-note">
                    Верхний текст над сеткой слотов станет заголовком окна (Inventory title). Текст внутри
                    слота с предметом попадёт в его описание (lore).
                  </div>
                </>
              )}

              {selectedElement.type === "shape" && (
                <>
                  <div className="gui-field-grid gui-field-grid-2">
                    <label className="gui-field">
                      <span>Заливка</span>
                      <input
                        type="color"
                        value={selectedElement.fill ?? "#000000"}
                        onFocus={beginEdit}
                        onChange={(event) =>
                          editElement(selectedElement.id, { fill: event.target.value })
                        }
                      />
                    </label>
                    <label className="gui-field">
                      <span>Рамка</span>
                      <input
                        type="color"
                        value={selectedElement.border ?? "#000000"}
                        onFocus={beginEdit}
                        onChange={(event) =>
                          editElement(selectedElement.id, { border: event.target.value })
                        }
                      />
                    </label>
                  </div>
                  <label className="gui-range-row">
                    <span>Непрозрачность заливки</span>
                    <b>{Math.round((selectedElement.fillAlpha ?? 1) * 100)}%</b>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round((selectedElement.fillAlpha ?? 1) * 100)}
                      style={{ "--fill": `${Math.round((selectedElement.fillAlpha ?? 1) * 100)}%` } as CSSProperties}
                      onFocus={beginEdit}
                      onChange={(event) =>
                        editElement(selectedElement.id, { fillAlpha: Number(event.target.value) / 100 })
                      }
                    />
                  </label>
                  <label className="gui-range-row">
                    <span>Толщина рамки</span>
                    <b>{selectedElement.borderWidth ?? 0} px</b>
                    <input
                      type="range"
                      min={0}
                      max={8}
                      step={1}
                      value={selectedElement.borderWidth ?? 0}
                      style={{ "--fill": `${((selectedElement.borderWidth ?? 0) / 8) * 100}%` } as CSSProperties}
                      onFocus={beginEdit}
                      onChange={(event) =>
                        editElement(selectedElement.id, { borderWidth: Number(event.target.value) })
                      }
                    />
                  </label>
                </>
              )}

              {selectedElement.type === "image" && (
                <>
                  <div className="gui-note">
                    {selectedElement.fileName ?? "Картинка"} · {selectedElement.w}×{selectedElement.h} px.
                    При экспорте картинка станет PNG в images/ и в ресурспаке.
                  </div>
                  <button className="gui-wide-btn" onClick={() => replaceImageInputRef.current?.click()}>
                    🖼 Заменить картинку
                  </button>
                  <input
                    ref={replaceImageInputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void replaceImage(file);
                      event.target.value = "";
                    }}
                  />
                </>
              )}

              {selectedElement.type === "item" && (
                <>
                  <label className="gui-field">
                    <span>Предмет (Material)</span>
                    <input
                      list="gui-item-materials"
                      value={selectedElement.itemId ?? ""}
                      onFocus={beginEdit}
                      onChange={(event) =>
                        editElement(selectedElement.id, {
                          itemId: event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ""),
                        })
                      }
                      spellCheck={false}
                    />
                    <datalist id="gui-item-materials">
                      {GUI_ITEMS.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </datalist>
                  </label>
                  <label className="gui-field">
                    <span>Подпись в меню</span>
                    <input
                      value={selectedElement.label ?? ""}
                      onFocus={beginEdit}
                      onChange={(event) => editElement(selectedElement.id, { label: event.target.value })}
                    />
                  </label>
                  {(() => {
                    const slot = slotOfElement(design, selectedElement);
                    const known = hasItemIcon(selectedElement.itemId ?? "");
                    return (
                      <div className="gui-item-info">
                        {known && (
                          <img
                            src={itemDataUrl(selectedElement.itemId ?? "")}
                            alt=""
                            className="gui-item-info-icon"
                          />
                        )}
                        <span>
                          {slot
                            ? `Слот ${slot.index} (col ${slot.col}, row ${slot.row})`
                            : "Вне сетки слотов — в Java-код не попадёт, останется описанием"}
                        </span>
                      </div>
                    );
                  })()}
                </>
              )}

              <div className="gui-action-grid">
                <button onClick={() => reorderElement(selectedElement.id, 1)} title="Поднять слой выше">
                  ↑ Выше
                </button>
                <button onClick={() => reorderElement(selectedElement.id, -1)} title="Опустить слой ниже">
                  ↓ Ниже
                </button>
                <button onClick={duplicateSelected} title="Дублировать слой (Ctrl+D)">
                  ⧉ Дублировать
                </button>
                <button onClick={copySelected} title="Копировать слой (Ctrl+C)">
                  Копировать
                </button>
                <button onClick={pasteClipboard} title="Вставить скопированный слой (Ctrl+V)">
                  Вставить
                </button>
                <button onClick={bakeSelected} title="Перенести слой в пиксельный рисунок">
                  В рисунок
                </button>
              </div>
              <button className="gui-wide-btn gui-danger-btn" onClick={deleteSelected} title="Удалить слой (Delete)">
                ✕ Удалить слой
              </button>
            </div>
          ) : (
            <div className="gui-empty-props">
              Выберите слой на холсте или в списке ниже. Текст, фигуры, картинки и предметы настраиваются
              здесь.
            </div>
          )}

          <div className="gui-side-title">
            Слои <span className="gui-side-count">{design.elements.length}</span>
          </div>
          <div className="gui-layers">
            {design.elements.length === 0 && (
              <div className="gui-empty-props">
                Слоёв пока нет. Возьмите «Текст» или «Предмет» слева и кликните по холсту.
              </div>
            )}
            {[...design.elements].reverse().map((element) => (
              <div
                key={element.id}
                className={[
                  "gui-layer",
                  selectedId === element.id ? "selected" : "",
                  element.visible ? "" : "is-hidden",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => setSelectedId(element.id)}
                title={element.name}
              >
                <button
                  className="gui-layer-icon"
                  title={element.visible ? "Скрыть слой" : "Показать слой"}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleVisible(element.id);
                  }}
                >
                  {element.visible ? "👁" : "–"}
                </button>
                <button
                  className="gui-layer-icon"
                  title={element.locked ? "Разблокировать" : "Заблокировать"}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleLocked(element.id);
                  }}
                >
                  {element.locked ? "🔒" : "🔓"}
                </button>
                <span className={`gui-layer-badge ${element.type}`} title={TYPE_LABELS[element.type]}>
                  {TYPE_GLYPHS[element.type]}
                </span>
                <span className="gui-layer-name">{element.name}</span>
                {element.type === "item" && element.itemId && hasItemIcon(element.itemId) && (
                  <img className="gui-layer-thumb" src={itemDataUrl(element.itemId)} alt="" draggable={false} />
                )}
              </div>
            ))}
          </div>
          <div className="gui-side-note">
            Слои идут сверху вниз: верхний рисуется последним. Скрытые слои не попадают в экспорт кода.
          </div>
        </aside>
      </div>

      <div className="gui-statusbar">
        <span className="gui-status-hint">{TOOL_HINTS[tool]}</span>
        <span className="gui-status-right">
          {selectedElement && (
            <span className="gui-status-selected">
              {selectedElement.name}: ({selectedElement.x}, {selectedElement.y}) {selectedElement.w}×
              {selectedElement.h}
            </span>
          )}
          <span>{hoverPos ? `X: ${hoverPos.x}, Y: ${hoverPos.y}` : "X: —, Y: —"}</span>
          <span>
            {design.width}×{design.height} px
          </span>
          <span>×{zoom}</span>
        </span>
      </div>

      {exportTab && (
        <GuiExportDialog
          design={design}
          raster={rasterRef.current}
          layoutImages={imageCacheRef.current}
          initialTab={exportTab}
          onClose={() => setExportTab(null)}
          onOpenAi={() => setGuiStudioOpen(false)}
        />
      )}
    </div>
  );
}
