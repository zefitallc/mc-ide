/**
 * Библиотека предметов для GUI-студии.
 *
 * Основной источник иконок — настоящие текстуры Minecraft: они приходят
 * из главного процесса (`mcassets:resolve`) как data: URL из клиента
 * .minecraft, кэша Gradle fabric-loom или выбранного ресурспака.
 * Нарисованные вручную пиксельные карты 16×16 ниже — запасной вариант,
 * когда текстуры Minecraft недоступны (нет клиента и ресурспака).
 *
 * Идентификатор предмета — имя Material из Bukkit: генератор кода
 * подставляет его в Java-код без догадок.
 */

export type GuiItemDef = {
  /** Имя Material из Bukkit/Paper. */
  id: string;
  /** Название для интерфейса. */
  label: string;
  palette: Record<string, string>;
  rows: string[];
};

const APPLE_ROWS = [
  "........s.......",
  ".......s.gG.....",
  ".......s.gg.....",
  "....oooooooo....",
  "...oRRrrrrrdo...",
  "..oRrrrrrrrredo.",
  "..oRrrrrrrrredo.",
  "..orrrrrrrrredo.",
  "..orrrrrrrrdddo.",
  "..orrrrrrrdddo..",
  "..odrrrrrrdddo..",
  "...oddrrddddo...",
  "....oddddddo....",
  ".....odddo......",
  "......ooo.......",
  "................",
];

const INGOT_ROWS = [
  "................",
  "................",
  "................",
  "...oooooooooo...",
  "..owllllccccdo..",
  ".owlllccccdddeo.",
  ".olllcccdddeefo.",
  ".ollccccdddeffo.",
  ".olcccdddeefffo.",
  ".occddddeeeffgo.",
  ".ocddeeeeffgggo.",
  ".oddeeefffggggo.",
  "..oeeeeffggggo..",
  "...oooooooooo...",
  "................",
  "................",
];

export const GUI_ITEMS: GuiItemDef[] = [
  {
    id: "DIAMOND",
    label: "Алмаз",
    palette: {
      o: "#0b2a3a", w: "#d4fdff", l: "#9cf5ff", c: "#56e0f2",
      d: "#2fc4dc", e: "#1fa5c0", f: "#168aa6", g: "#0f6f87",
    },
    rows: [
      "................",
      ".....oooooo.....",
      "....owlllcco....",
      "...owlcccceeo...",
      "..owlcccdddeeo..",
      ".owlccdddeeeffo.",
      ".olccdddeeefffo.",
      "..ocdddeeeffo...",
      "...oddeeeffo....",
      "....odeeffo.....",
      ".....deefo......",
      "......defo......",
      ".......do.......",
      "........o.......",
      "................",
      "................",
    ],
  },
  {
    id: "EMERALD",
    label: "Изумруд",
    palette: {
      o: "#08301a", w: "#e0ffe8", l: "#9cffb4", c: "#55e273",
      d: "#36c458", e: "#23a545", f: "#188536", g: "#106b2b",
    },
    rows: [
      "................",
      "......oooo......",
      "....oowwlcoo....",
      "...owwllccceo...",
      "..owwllcccddeo..",
      ".owwllcccdddeeo.",
      ".owlclccdddeefo.",
      ".owlccdddeeeffo.",
      ".olccddeeefffgo.",
      "..ocddeeeffggo..",
      "...oddefffggo...",
      "....odeffggo....",
      ".....oefggo.....",
      "......oooo......",
      "................",
      "................",
    ],
  },
  {
    id: "GOLD_INGOT",
    label: "Золотой слиток",
    palette: {
      o: "#4a3208", w: "#fff8c4", l: "#ffe680", c: "#ffd23f",
      d: "#f0ad1c", e: "#cf8c10", f: "#a86a0a", g: "#7d4c06",
    },
    rows: INGOT_ROWS,
  },
  {
    id: "IRON_INGOT",
    label: "Железный слиток",
    palette: {
      o: "#2a2f38", w: "#ffffff", l: "#eef2f7", c: "#d5dce6",
      d: "#b9c2cf", e: "#9aa4b3", f: "#7c8695", g: "#5f6877",
    },
    rows: INGOT_ROWS,
  },
  {
    id: "DIAMOND_SWORD",
    label: "Алмазный меч",
    palette: {
      o: "#0e1a24", w: "#e6fdff", l: "#9bf3ff", c: "#56dcf0",
      d: "#2aa9c4", y: "#ffd23f", b: "#8a5a2b",
    },
    rows: [
      ".......oo.......",
      "......owlo......",
      "......owlo......",
      "......olco......",
      "......olco......",
      "......occo......",
      "......occo......",
      "......ocdo......",
      "......ocdo......",
      "..ooooocdooooo..",
      "..oyyyyddyyyyo..",
      "..ooooocdooooo..",
      ".......bbo......",
      ".......bbo......",
      "......oyyo......",
      "......oooo......",
    ],
  },
  {
    id: "APPLE",
    label: "Яблоко",
    palette: {
      o: "#3a0c0c", R: "#ff7a7a", r: "#e63b3b", d: "#b32222",
      e: "#8a1616", s: "#5a3a1a", g: "#3fae3f", G: "#7fe07f",
    },
    rows: APPLE_ROWS,
  },
  {
    id: "GOLDEN_APPLE",
    label: "Золотое яблоко",
    palette: {
      o: "#4a3208", R: "#fff8c4", r: "#ffe066", d: "#f2b21f",
      e: "#cf8c10", s: "#5a3a1a", g: "#3fae3f", G: "#7fe07f",
    },
    rows: APPLE_ROWS,
  },
  {
    id: "CRAFTING_TABLE",
    label: "Верстак",
    palette: {
      o: "#3a2410", w: "#d9a86a", l: "#c8965a", c: "#b58348",
      d: "#93653a", g: "#6b451f",
    },
    rows: [
      "oooooooooooooooo",
      "owwwlcllcllccddo",
      "olglglglglglglgo",
      "oclglglglglglgdo",
      "olglglglglglglgo",
      "oclglglglglglgdo",
      "olglglglglglglgo",
      "oclglglglglglgdo",
      "olglglglglglglgo",
      "oclglglglglglgdo",
      "olglglglglglglgo",
      "oclglglglglglgdo",
      "odggggggggggggdo",
      "oddcccccccccdddo",
      "oddddddddddddddo",
      "oooooooooooooooo",
    ],
  },
  {
    id: "BOOK",
    label: "Книга",
    palette: {
      o: "#1d1208", l: "#8a5528", c: "#6b3f1d", d: "#4a2a12",
      p: "#f2e6c9", P: "#ffffff",
    },
    rows: [
      "................",
      "...oooooooooo...",
      "..olllllllccdo..",
      "..olpppppppcco..",
      "..olpPPPPppcco..",
      "..olpPPPPppcco..",
      "..olpPPPPppcco..",
      "..olpPPPPppcco..",
      "..olpPPPPppcco..",
      "..olpppppppcco..",
      "..olllllllccdo..",
      "..occcccccdddo..",
      "..oddddddddddo..",
      "...oooooooooo...",
      "................",
      "................",
    ],
  },
  {
    id: "POTION",
    label: "Зелье",
    palette: {
      o: "#1a1a22", c: "#a8763e", C: "#d9a25a", g: "#cfe8f5",
      w: "#ffffff", R: "#ff8a8a", r: "#e84a4a", d: "#a82a2a",
    },
    rows: [
      "................",
      "......oooo......",
      "......ocCo......",
      "......ocCo......",
      ".....oocCoo.....",
      ".....oggggo.....",
      "....ogwwgggo....",
      "...ogwwgggggo...",
      "..ogwggggggggo..",
      "..ogRrrrrrrro...",
      "..ogRrrrrrrrro..",
      "..ogrrrrrrrrro..",
      "..odrrrdrrrrdo..",
      "...oddrddddddo..",
      "....oddddddo....",
      ".....oooooo.....",
    ],
  },
  {
    id: "COMPASS",
    label: "Компас",
    palette: {
      o: "#1a1a1a", g: "#7a7a82", G: "#4a4a52", f: "#d8d8e0",
      F: "#ffffff", r: "#e63b3b", b: "#3a7bd5",
    },
    rows: [
      "................",
      ".....oooooo.....",
      "...ooggggggoo...",
      "..ogggGGGGgggo..",
      ".ogggoooooooggo.",
      ".oggofFFFFFoggo.",
      ".oggofFFrFFoggo.",
      ".oggofFFrFFoggo.",
      ".oggofFFrFFoggo.",
      ".oggofFFbFFoggo.",
      ".oggofFFbFFoggo.",
      ".oggofFFFFFoggo.",
      ".ogggoooooooggo.",
      "..oggggggggggo..",
      "...ooggggggoo...",
      ".....oooooo.....",
    ],
  },
  {
    id: "NETHER_STAR",
    label: "Звезда Незера",
    palette: {
      o: "#4a4a52", w: "#ffffff", l: "#f2f2e6", c: "#d9d9c9",
      d: "#b8b8a8", e: "#8f8f82",
    },
    rows: [
      "................",
      ".......oo.......",
      "......owwo......",
      "......owlo......",
      "......owlo......",
      "..ooooowloooooo.",
      ".owllllwwllllco.",
      "..occcwwwwccco..",
      "...oddwwwwddo...",
      "..occcwwwwccco..",
      ".owllllwwllllco.",
      "..ooooowloooooo.",
      "......owlo......",
      "......owlo......",
      "......owwo......",
      ".......oo.......",
    ],
  },
  {
    id: "GOLD_NUGGET",
    label: "Золотой самородок",
    palette: {
      o: "#4a3208", w: "#fff8c4", l: "#ffe680", c: "#ffd23f",
      d: "#f0ad1c", e: "#cf8c10", f: "#a86a0a", g: "#7d4c06",
    },
    rows: [
      "................",
      ".....oooooo.....",
      "...oowwlllcoo...",
      "..owwlllcccceo..",
      ".owwllccccddeo..",
      ".owlllcccdddeo..",
      ".owllcccdddeefo.",
      ".olllcccdddeefo.",
      ".olllcccdddeefo.",
      ".olccccdddeeffo.",
      ".occcdddeeefffo.",
      "..ocddeeeffggo..",
      "..oddeeeffgggo..",
      "...ooddeffooo...",
      ".....oooooo.....",
      "................",
    ],
  },
  {
    id: "BARRIER",
    label: "Барьер",
    palette: { o: "#3a0c0c", r: "#e63b3b", w: "#ffffff" },
    rows: [
      "................",
      ".....oooooo.....",
      "...oorrrrrroo...",
      "..orrrrrrrrro...",
      ".orrrrrrrrrrro..",
      ".orrrrrrrrrrrro.",
      ".orrrrwwwwrrrro.",
      ".orrrrrwwrrrrro.",
      ".orrrrrrwwrrrro.",
      ".orrrrrwwwrrrro.",
      ".orrrrwwwrrrrro.",
      ".orrrwwwrrrrrro.",
      ".orrrrrrrrrrrro.",
      "..orrrrrrrrro...",
      "...oorrrrrroo...",
      ".....oooooo.....",
    ],
  },
  {
    id: "ARROW",
    label: "Стрела",
    palette: {
      o: "#1a1a1a", f: "#f2f2f2", s: "#8a5a2b", w: "#e8e8e8", l: "#b8b8b8",
    },
    rows: [
      "................",
      "............ooo.",
      "............offo",
      "............offo",
      "...........oswlo",
      "..........oswlo.",
      ".........oswlo..",
      "........oswlo...",
      ".......oswlo....",
      "......oswlo.....",
      ".oo..oswlo......",
      ".owwoswlo.......",
      ".owwswlo........",
      "..owwlo.........",
      "...ooo..........",
      "................",
    ],
  },
  {
    id: "CLOCK",
    label: "Часы",
    palette: {
      o: "#4a3208", g: "#ffd23f", l: "#ffe680", d: "#d18f12",
      f: "#f5f0d8", h: "#2a2a30",
    },
    rows: [
      "................",
      ".....oooooo.....",
      "...ooggggggoo...",
      "..ogglllggggdo..",
      ".ogglllgggggddo.",
      ".ogllgfffffgddo.",
      ".ogggfffffffhdo.",
      ".ogggffhffffhdo.",
      ".ogggffhffffddo.",
      ".ogggffhhhhfddo.",
      ".ogggfffffffddo.",
      "..odggfffffgdo..",
      "..oddggggggddo..",
      "...ooddddddoo...",
      ".....oooooo.....",
      "................",
    ],
  },
];

/* --- Настоящие текстуры Minecraft ---------------------------------------- */

const TEXTURE_CACHE_KEY = "mc-ide.guiItemTextures.v1";

const realDataUrls = new Map<string, string>();
const realImages = new Map<string, HTMLImageElement>();
const textureListeners = new Set<() => void>();

const canvasCache = new Map<string, HTMLCanvasElement>();
const dataUrlCache = new Map<string, string>();

/** Подписаться на приход настоящих текстур (вернуть отписку). */
export function onItemTexturesChange(listener: () => void): () => void {
  textureListeners.add(listener);
  return () => {
    textureListeners.delete(listener);
  };
}

function notifyTextures(): void {
  for (const listener of textureListeners) listener();
}

function saveCachedRealTextures(): void {
  try {
    localStorage.setItem(TEXTURE_CACHE_KEY, JSON.stringify(Object.fromEntries(realDataUrls)));
  } catch {
    // Переполнение localStorage не критично: текстуры перезагрузятся из Minecraft.
  }
}

/**
 * Применить настоящие текстуры (ключи — имена Material, значения — PNG data: URL).
 * Их можно сразу показывать в списках, а для canvas картинка декодируется
 * асинхронно и по готовности вызывает подписчиков.
 */
export function applyRealItemTextures(textures: Record<string, string>, persist = true): void {
  let changed = false;
  for (const [id, dataUrl] of Object.entries(textures)) {
    if (!dataUrl || !dataUrl.startsWith("data:image/")) continue;
    if (realDataUrls.get(id) === dataUrl) continue;
    realDataUrls.set(id, dataUrl);
    changed = true;
    const image = new Image();
    image.onload = () => {
      realImages.set(id, image);
      notifyTextures();
    };
    image.src = dataUrl;
  }
  if (changed) {
    if (persist) saveCachedRealTextures();
    notifyTextures();
  }
}

/** Показать текстуры из прошлого сеанса сразу, не дожидаясь главного процесса. */
export function loadCachedRealTextures(): void {
  try {
    const raw = localStorage.getItem(TEXTURE_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object") {
      applyRealItemTextures(parsed as Record<string, string>, false);
    }
  } catch {
    // Битый кэш просто игнорируем.
  }
}

/** Загружена ли настоящая текстура для canvas. */
export function hasRealTexture(id: string): boolean {
  return realImages.has(id);
}

/** Источник для отрисовки предмета на canvas: текстура Minecraft или запасная карта. */
export function itemDrawSource(id: string): CanvasImageSource | null {
  const image = realImages.get(id);
  if (image) return image;
  return itemCanvas(id);
}

/** Canvas 16×16 с запасной пиксельной иконкой (или null для неизвестного). */
export function itemCanvas(id: string): HTMLCanvasElement | null {
  const cached = canvasCache.get(id);
  if (cached) return cached;
  const def = GUI_ITEMS.find((item) => item.id === id);
  if (!def) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  def.rows.forEach((row, y) => {
    for (let x = 0; x < 16; x++) {
      const ch = row[x];
      if (!ch || ch === ".") continue;
      const color = def.palette[ch];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    }
  });
  canvasCache.set(id, canvas);
  return canvas;
}

/** PNG-иконка как data: URL: настоящая текстура Minecraft, если есть, иначе запасная. */
export function itemDataUrl(id: string): string {
  const real = realDataUrls.get(id);
  if (real) return real;
  const cached = dataUrlCache.get(id);
  if (cached !== undefined) return cached;
  const canvas = itemCanvas(id);
  const url = canvas ? canvas.toDataURL("image/png") : "";
  dataUrlCache.set(id, url);
  return url;
}

/** Название предмета по имени Material. */
export function itemLabel(id: string): string {
  return GUI_ITEMS.find((item) => item.id === id)?.label ?? id;
}

/** Есть ли иконка для предмета: в библиотеке, среди настоящих текстур или запасных карт. */
export function hasItemIcon(id: string): boolean {
  return GUI_ITEMS.some((item) => item.id === id) || realImages.has(id) || realDataUrls.has(id);
}
