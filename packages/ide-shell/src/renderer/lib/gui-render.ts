/**
 * Отрисовка документа GUI-студии на canvas.
 *
 * Одна и та же функция рисует и холст в редакторе, и превью для экспорта,
 * и текстуру для ресурспака: так то, что видит пользователь, совпадает
 * с тем, что уходит в PNG и ZIP.
 */
import { itemDrawSource } from "./gui-items.js";
import type { GuiDesign, GuiElement, GuiRaster } from "./gui-types.js";

export type ImageMap = Map<string, HTMLImageElement>;

/** Цвета Minecraft в кодах §/& (классическая палитра). */
export const MC_COLORS: Record<string, string> = {
  "0": "#000000",
  "1": "#0000AA",
  "2": "#00AA00",
  "3": "#00AAAA",
  "4": "#AA0000",
  "5": "#AA00AA",
  "6": "#FFAA00",
  "7": "#AAAAAA",
  "8": "#555555",
  "9": "#5555FF",
  a: "#55FF55",
  b: "#55FFFF",
  c: "#FF5555",
  d: "#FF55FF",
  e: "#FFFF55",
  f: "#FFFFFF",
};

const FONT_STACK = '"Minecraft", Consolas, "Courier New", monospace';

function parseHex(hex: string): { r: number; g: number; b: number } {
  let value = (hex || "#000000").replace("#", "").trim();
  if (value.length === 3) {
    value = value
      .split("")
      .map((ch) => ch + ch)
      .join("");
  }
  const num = Number.parseInt(value.slice(0, 6), 16);
  if (!Number.isFinite(num)) return { r: 0, g: 0, b: 0 };
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function toHex(r: number, g: number, b: number): string {
  const part = (channel: number) => {
    const clamped = Math.max(0, Math.min(255, Math.round(channel)));
    return clamped.toString(16).padStart(2, "0");
  };
  return `#${part(r)}${part(g)}${part(b)}`;
}

function mixHex(a: string, b: string, t: number): string {
  const first = parseHex(a);
  const second = parseHex(b);
  return toHex(
    first.r + (second.r - first.r) * t,
    first.g + (second.g - first.g) * t,
    first.b + (second.b - first.b) * t,
  );
}

/** Осветлить (amount > 0) или затемнить (amount < 0) цвет. */
export function shade(hex: string, amount: number): string {
  return amount >= 0 ? mixHex(hex, "#ffffff", amount) : mixHex(hex, "#000000", -amount);
}

/** Ближайший цветовой код Minecraft для HEX-цвета. */
export function hexToMcCode(hex: string): string {
  const target = parseHex(hex);
  let best = "f";
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [code, value] of Object.entries(MC_COLORS)) {
    const color = parseHex(value);
    const distance =
      (target.r - color.r) ** 2 + (target.g - color.g) ** 2 + (target.b - color.b) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = code;
    }
  }
  return best;
}

/** Текст слоя в формате Minecraft с цветовыми кодами (&a, &l и т.п.). */
export function toLegacyText(element: GuiElement): string {
  const text = element.text ?? "";
  if (/(?:&|§)[0-9a-fk-or]/i.test(text)) return text;
  const code = hexToMcCode(element.color ?? "#ffffff");
  return `&${code}${element.bold ? "&l" : ""}${text}`;
}

export type TextRun = {
  text: string;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
};

/** Разбор текста с кодами Minecraft на строки и однотипные отрезки. */
export function parseLegacyLines(text: string, baseColor: string): TextRun[][] {
  const lines: TextRun[][] = [[]];
  let color = baseColor;
  let bold = false;
  let italic = false;
  let underline = false;
  let buffer = "";

  const flush = () => {
    if (!buffer) return;
    lines[lines.length - 1]!.push({ text: buffer, color, bold, italic, underline });
    buffer = "";
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\n") {
      flush();
      lines.push([]);
      continue;
    }
    if ((ch === "&" || ch === "§") && i + 1 < text.length) {
      const code = text[i + 1]!.toLowerCase();
      if (code === "l" || code === "o" || code === "n" || code === "r" || MC_COLORS[code]) {
        flush();
        if (code === "l") bold = true;
        else if (code === "o") italic = true;
        else if (code === "n") underline = true;
        else if (code === "r") {
          color = baseColor;
          bold = false;
          italic = false;
          underline = false;
        } else {
          color = MC_COLORS[code]!;
        }
        i += 1;
        continue;
      }
    }
    buffer += ch;
  }
  flush();
  return lines;
}

type PanelPalette = {
  body: string;
  outer: string;
  light: string;
  dark: string;
  slotFill: string;
  slotDark: string;
  slotLight: string;
};

function paletteFor(design: GuiDesign): PanelPalette {
  const { style, color } = design.background;
  switch (style) {
    case "chest":
      return {
        body: "#c6c6c6",
        outer: "#000000",
        light: "#ffffff",
        dark: "#555555",
        slotFill: "#8b8b8b",
        slotDark: "#373737",
        slotLight: "#ffffff",
      };
    case "light":
      return {
        body: "#f2f2f5",
        outer: "#8f8f9c",
        light: "#ffffff",
        dark: "#c4c4d0",
        slotFill: "#e2e2ea",
        slotDark: "#a4a4b4",
        slotLight: "#ffffff",
      };
    case "custom": {
      const base = color || "#3a3a46";
      return {
        body: base,
        outer: shade(base, -0.55),
        light: shade(base, 0.3),
        dark: shade(base, -0.28),
        slotFill: shade(base, -0.2),
        slotDark: shade(base, -0.5),
        slotLight: shade(base, 0.28),
      };
    }
    case "image":
      return {
        body: "#000000",
        outer: "rgba(0,0,0,0.6)",
        light: "rgba(255,255,255,0.22)",
        dark: "rgba(0,0,0,0.45)",
        slotFill: "rgba(0,0,0,0.35)",
        slotDark: "rgba(0,0,0,0.55)",
        slotLight: "rgba(255,255,255,0.2)",
      };
    case "transparent":
      return {
        body: "rgba(0,0,0,0)",
        outer: "rgba(0,0,0,0.55)",
        light: "rgba(255,255,255,0.2)",
        dark: "rgba(0,0,0,0.35)",
        slotFill: "rgba(0,0,0,0.3)",
        slotDark: "rgba(0,0,0,0.5)",
        slotLight: "rgba(255,255,255,0.2)",
      };
    case "dark":
    default:
      return {
        body: "#1b1b22",
        outer: "#050508",
        light: "#3a3a48",
        dark: "#0c0c12",
        slotFill: "#101016",
        slotDark: "#060609",
        slotLight: "#2f2f3c",
      };
  }
}

function drawPanelBackground(
  ctx: CanvasRenderingContext2D,
  design: GuiDesign,
  images: ImageMap,
): void {
  const { width: w, height: h, background } = design;
  const palette = paletteFor(design);

  if (background.style === "image" && background.imageSrc) {
    const image = images.get(background.imageSrc);
    if (image && image.complete && image.naturalWidth > 0) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(image, 0, 0, w, h);
      return;
    }
    ctx.fillStyle = background.color || "#1b1b22";
    ctx.fillRect(0, 0, w, h);
  } else if (background.style !== "transparent") {
    ctx.fillStyle = palette.body;
    ctx.fillRect(0, 0, w, h);
  }

  if (background.style === "transparent" || w < 4 || h < 4) return;

  // Рамка с фаской: снаружи тень, сверху-слева свет, снизу-справа тень.
  ctx.fillStyle = palette.outer;
  ctx.fillRect(0, 0, w, 1);
  ctx.fillRect(0, h - 1, w, 1);
  ctx.fillRect(0, 1, 1, h - 2);
  ctx.fillRect(w - 1, 1, 1, h - 2);

  ctx.fillStyle = palette.light;
  ctx.fillRect(1, 1, w - 2, 1);
  ctx.fillRect(1, 2, 1, h - 4);

  ctx.fillStyle = palette.dark;
  ctx.fillRect(1, h - 2, w - 2, 1);
  ctx.fillRect(w - 2, 2, 1, h - 4);
}

function drawSlots(ctx: CanvasRenderingContext2D, design: GuiDesign): void {
  if (!design.slots.enabled) return;
  const palette = paletteFor(design);
  const { cols, rows, originX, originY, pitch } = design.slots;
  const size = Math.max(6, pitch);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = originX + col * pitch;
      const y = originY + row * pitch;
      if (x + size <= 0 || y + size <= 0 || x >= design.width || y >= design.height) continue;
      ctx.fillStyle = palette.slotFill;
      ctx.fillRect(x, y, size, size);
      ctx.fillStyle = palette.slotDark;
      ctx.fillRect(x, y, size, 1);
      ctx.fillRect(x, y + 1, 1, size - 1);
      ctx.fillStyle = palette.slotLight;
      ctx.fillRect(x, y + size - 1, size, 1);
      ctx.fillRect(x + size - 1, y + 1, 1, size - 1);
    }
  }
}

let scratchCanvas: HTMLCanvasElement | null = null;

/** Растр как canvas для наложения поверх фона (putImageData заменяет пиксели). */
function rasterToCanvas(raster: GuiRaster): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  if (!scratchCanvas) scratchCanvas = document.createElement("canvas");
  if (scratchCanvas.width !== raster.width) scratchCanvas.width = raster.width;
  if (scratchCanvas.height !== raster.height) scratchCanvas.height = raster.height;
  const ctx = scratchCanvas.getContext("2d");
  if (!ctx) return null;
  const image = ctx.createImageData(raster.width, raster.height);
  image.data.set(raster.data);
  ctx.putImageData(image, 0, 0);
  return scratchCanvas;
}

function fontFor(run: { bold: boolean; italic: boolean }, size: number): string {
  return `${run.italic ? "italic " : ""}${run.bold ? "bold " : ""}${size}px ${FONT_STACK}`;
}

function drawTextElement(ctx: CanvasRenderingContext2D, element: GuiElement): void {
  const fontSize = Math.max(4, Math.round(element.fontSize ?? 8));
  const lineHeight = fontSize + 2;
  const lines = parseLegacyLines(element.text ?? "", element.color ?? "#ffffff");
  const opacity = element.opacity ?? 1;
  const align = element.align ?? "left";

  ctx.save();
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  lines.forEach((runs, lineIndex) => {
    const measured = runs.map((run) => {
      ctx.font = fontFor(run, fontSize);
      return ctx.measureText(run.text).width;
    });
    const total = measured.reduce((sum, value) => sum + value, 0);
    let x =
      element.x +
      (align === "center" ? (element.w - total) / 2 : align === "right" ? element.w - total : 0);
    const y = element.y + lineIndex * lineHeight;
    runs.forEach((run, runIndex) => {
      const width = measured[runIndex] ?? 0;
      ctx.font = fontFor(run, fontSize);
      if (element.shadow) {
        ctx.globalAlpha = opacity * 0.6;
        ctx.fillStyle = "#000000";
        ctx.fillText(run.text, Math.round(x) + 1, Math.round(y) + 1);
      }
      ctx.globalAlpha = opacity;
      ctx.fillStyle = run.color;
      ctx.fillText(run.text, Math.round(x), Math.round(y));
      if (run.underline) {
        ctx.fillRect(Math.round(x), Math.round(y) + fontSize - 1, Math.round(width), 1);
      }
      x += width;
    });
  });
  ctx.restore();
}

function drawShapeElement(ctx: CanvasRenderingContext2D, element: GuiElement): void {
  const { x, y, w, h } = element;
  const opacity = element.opacity ?? 1;
  ctx.save();
  const fillAlpha = element.fillAlpha ?? 1;
  if (fillAlpha > 0 && element.fill) {
    ctx.globalAlpha = opacity * fillAlpha;
    ctx.fillStyle = element.fill;
    ctx.fillRect(x, y, w, h);
  }
  const borderWidth = Math.max(0, Math.round(element.borderWidth ?? 0));
  if (borderWidth > 0 && element.border) {
    ctx.globalAlpha = opacity;
    ctx.fillStyle = element.border;
    for (let i = 0; i < borderWidth && i * 2 < Math.min(w, h); i++) {
      ctx.fillRect(x + i, y + i, w - i * 2, 1);
      ctx.fillRect(x + i, y + h - 1 - i, w - i * 2, 1);
      ctx.fillRect(x + i, y + i + 1, 1, h - i * 2 - 2);
      ctx.fillRect(x + w - 1 - i, y + i + 1, 1, h - i * 2 - 2);
    }
  }
  ctx.restore();
}

function drawImageElement(
  ctx: CanvasRenderingContext2D,
  element: GuiElement,
  images: ImageMap,
): void {
  const image = element.src ? images.get(element.src) : undefined;
  if (!image || !image.complete || image.naturalWidth === 0) return;
  ctx.save();
  ctx.globalAlpha = element.opacity ?? 1;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, element.x, element.y, element.w, element.h);
  ctx.restore();
}

function drawItemElement(
  ctx: CanvasRenderingContext2D,
  element: GuiElement,
  images: ImageMap,
): void {
  ctx.save();
  ctx.globalAlpha = element.opacity ?? 1;
  ctx.imageSmoothingEnabled = false;
  const icon = element.itemId ? itemDrawSource(element.itemId) : null;
  if (icon) {
    ctx.drawImage(icon, element.x, element.y, element.w, element.h);
  } else if (element.label) {
    // Неизвестный предмет — хотя бы подпись, чтобы слой не пропал.
    ctx.fillStyle = "rgba(0,0,0,0.5)";
    ctx.fillRect(element.x, element.y, element.w, element.h);
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${Math.min(10, element.h)}px ${FONT_STACK}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.fillText(element.label.slice(0, 2), element.x + element.w / 2, element.y + element.h / 2);
  }
  void images;
  ctx.restore();
}

function drawElement(ctx: CanvasRenderingContext2D, element: GuiElement, images: ImageMap): void {
  switch (element.type) {
    case "text":
      drawTextElement(ctx, element);
      break;
    case "shape":
      drawShapeElement(ctx, element);
      break;
    case "image":
      drawImageElement(ctx, element, images);
      break;
    case "item":
      drawItemElement(ctx, element, images);
      break;
  }
}

/** Нарисовать один слой (нужно для «растеризовать в рисунок»). */
export function drawSingleElement(
  ctx: CanvasRenderingContext2D,
  element: GuiElement,
  images: ImageMap,
): void {
  drawElement(ctx, element, images);
}

export function drawDesign(
  ctx: CanvasRenderingContext2D,
  design: GuiDesign,
  raster: GuiRaster | null,
  images: ImageMap,
  options: { elements?: boolean } = {},
): void {
  const { width, height } = design;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, width, height);

  drawPanelBackground(ctx, design, images);
  drawSlots(ctx, design);

  if (raster && raster.width === width && raster.height === height) {
    const canvas = rasterToCanvas(raster);
    if (canvas) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(canvas, 0, 0);
    }
  }

  if (options.elements !== false) {
    for (const element of design.elements) {
      if (!element.visible) continue;
      drawElement(ctx, element, images);
    }
  }
  ctx.restore();
}

/** Загрузить картинки по data: URL в карту для отрисовки. */
export function loadImages(sources: string[]): Promise<ImageMap> {
  const unique = Array.from(new Set(sources.filter((source) => source.length > 0)));
  return new Promise((resolve) => {
    const map: ImageMap = new Map();
    let pending = unique.length;
    if (pending === 0) {
      resolve(map);
      return;
    }
    const done = () => {
      pending -= 1;
      if (pending <= 0) resolve(map);
    };
    for (const source of unique) {
      const image = new Image();
      image.onload = () => {
        map.set(source, image);
        done();
      };
      image.onerror = () => done();
      image.src = source;
    }
  });
}

/** Все data: URL, которые встречаются в документе (фон и слои-картинки). */
export function collectImageSources(design: GuiDesign): string[] {
  const sources: string[] = [];
  if (design.background.imageSrc) sources.push(design.background.imageSrc);
  for (const element of design.elements) {
    if (element.type === "image" && element.src) sources.push(element.src);
  }
  return sources;
}

/** Собрать PNG всего интерфейса (фон + рисунок + видимые слои). */
export async function renderDesignPng(
  design: GuiDesign,
  raster: GuiRaster,
  options: { elements?: boolean } = {},
  externalImages?: ImageMap,
): Promise<string> {
  const images = externalImages ?? (await loadImages(collectImageSources(design)));
  const canvas = document.createElement("canvas");
  canvas.width = design.width;
  canvas.height = design.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  drawDesign(ctx, design, raster, images, options);
  return canvas.toDataURL("image/png");
}

/** Растр (пиксельный слой) в PNG data: URL — для черновика в localStorage. */
export function rasterToPng(raster: GuiRaster): string {
  const canvas = document.createElement("canvas");
  canvas.width = raster.width;
  canvas.height = raster.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  const image = ctx.createImageData(raster.width, raster.height);
  image.data.set(raster.data);
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

/** Восстановить растр из PNG data: URL. */
export function rasterFromPng(
  png: string,
  width: number,
  height: number,
): Promise<GuiRaster | null> {
  return new Promise((resolve) => {
    if (!png) {
      resolve(null);
      return;
    }
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(image, 0, 0, width, height);
        const data = ctx.getImageData(0, 0, width, height);
        resolve({ width, height, data: data.data });
      } catch {
        resolve(null);
      }
    };
    image.onerror = () => resolve(null);
    image.src = png;
  });
}
