/**
 * Встроенная библиотека пиксельных иконок предметов для GUI-студии.
 *
 * Каждая иконка — карта 16×16 из символов палитры: точка означает
 * прозрачный пиксель. Из карты собирается canvas 16×16 (и data: URL для
 * превью и сохранения), поэтому в редакторе нет внешних зависимостей и
 * картинки работают офлайн. Идентификатор — имя Material из Bukkit:
 * генератор кода подставляет его в Java-код без догадок.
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
    rows: [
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
    ],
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
    id: "CHEST",
    label: "Сундук",
    palette: {
      o: "#2a1a0a", w: "#d9a25a", l: "#c98a45", c: "#b37333",
      d: "#945a22", e: "#6f4116", f: "#5a3410", g: "#f2c14e", G: "#b8862a",
    },
    rows: [
      "................",
      "..oooooooooooo..",
      ".owwllllllllcco.",
      ".owllllllcccddo.",
      ".ollllllccccddo.",
      ".olcccdddeeeeeo.",
      ".ooooooggggoooo.",
      ".ollllcggggcllo.",
      ".ollllcggggcllo.",
      ".ooooooggggoooo.",
      ".occcdddeeeeeeo.",
      ".occdddeeeefffo.",
      ".oddeeeeffffggo.",
      ".oooooooooooooo.",
      "................",
      "................",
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

const canvasCache = new Map<string, HTMLCanvasElement>();
const dataUrlCache = new Map<string, string>();

/** Canvas 16×16 с пиксельной иконкой предмета (или null для неизвестного). */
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

/** PNG-иконка как data: URL (для списков и сохранения). */
export function itemDataUrl(id: string): string {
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

/** Есть ли такой предмет во встроенной библиотеке. */
export function hasItemIcon(id: string): boolean {
  return GUI_ITEMS.some((item) => item.id === id);
}
