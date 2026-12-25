/**
 * Экспорт GUI-студии: JSON-схема, Java-код для Bukkit/Paper, описание
 * для нейросети и список файлов для ZIP-архива.
 *
 * Всё детерминировано: один и тот же документ даёт один и тот же текст,
 * поэтому результат удобно сравнивать, править руками и отдавать
 * нейросети как техническое задание.
 */
import { bukkitMaterial, isCustomItem, itemLabel } from "./gui-items.js";
import { findTitleElement, slotOfElement, type GuiDesign, type GuiElement } from "./gui-types.js";
import { hexToMcCode, toLegacyText } from "./gui-render.js";

/** Подпись предмета для описаний: у своих иконок — название и базовый Material. */
function itemMaterialNote(itemId: string): string {
  const material = bukkitMaterial(itemId || "STONE");
  if (isCustomItem(itemId)) return `своя иконка «${itemLabel(itemId)}» → Material.${material}`;
  return `\`${itemId || "STONE"}\` (Material.${material})`;
}

export type GuiExportOptions = {
  packageName: string;
  className: string;
  namespace: string;
};

export type CollectedImage = {
  src: string;
  fileName: string;
  /** Путь внутри ZIP-архива: images/<name>.png */
  path: string;
  usedBy: string[];
};

export type GuiExport = {
  options: GuiExportOptions;
  images: CollectedImage[];
  textureName: string;
  javaFile: string;
  json: string;
  java: string;
  description: string;
  prompt: string;
};

const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh",
  з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o",
  п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c",
  ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

function transliterate(text: string): string {
  let out = "";
  for (const char of text) {
    const lower = char.toLowerCase();
    const mapped = TRANSLIT[lower];
    if (mapped === undefined) out += char;
    else if (char === lower) out += mapped;
    else out += mapped.charAt(0).toUpperCase() + mapped.slice(1);
  }
  return out;
}

/** Имя файла/текстуры: латиница, цифры, дефис. */
export function slugifyName(value: string, fallback = "gui"): string {
  const latin = transliterate(value || "");
  const slug = latin
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || fallback;
}

/** Класс по умолчанию из имени интерфейса: «Серверное меню» → ServerMenuGui. */
export function defaultClassName(name: string): string {
  const latin = transliterate(name || "").replace(/[^A-Za-z0-9]+/g, " ").trim();
  const pascal = latin
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
  if (!pascal) return "CustomGui";
  const safe = /^[A-Za-z_]/.test(pascal) ? pascal : `Gui${pascal}`;
  return /(?:Gui|Menu)$/.test(safe) ? safe : `${safe}Gui`;
}

export function safeClassName(value: string): string {
  const cleaned = transliterate(value || "").replace(/[^A-Za-z0-9_]/g, "");
  if (!cleaned) return "CustomGui";
  const safe = /^[A-Za-z_]/.test(cleaned) ? cleaned : `Gui${cleaned}`;
  return safe.charAt(0).toUpperCase() + safe.slice(1);
}

export function safePackageName(value: string): string {
  const segments = (value || "")
    .split(".")
    .map((segment) => transliterate(segment).replace(/[^A-Za-z0-9_]/g, ""))
    .filter(Boolean)
    .map((segment, index) => {
      if (/^[0-9]/.test(segment)) return `p${segment}`;
      return index === 0 ? segment.toLowerCase() : segment;
    });
  return segments.length > 0 ? segments.join(".") : "com.example.gui";
}

export function safeNamespace(value: string): string {
  const cleaned = slugifyName(value || "gui").replace(/-/g, "_");
  return /^[a-z]/.test(cleaned) ? cleaned : `gui_${cleaned}`;
}

function normalizeOptions(options: Partial<GuiExportOptions> | undefined, design: GuiDesign): GuiExportOptions {
  return {
    packageName: safePackageName(options?.packageName || "com.example.gui"),
    className: safeClassName(options?.className || defaultClassName(design.name)),
    namespace: safeNamespace(options?.namespace || design.name || "gui"),
  };
}

function javaString(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
}

function commentSafe(value: string): string {
  return value.replace(/\*\//g, "* /").replace(/[\r\n]+/g, " ").trim();
}

/** Собрать картинки документа: каждая становится PNG в images/. */
export function collectImages(design: GuiDesign): CollectedImage[] {
  const bySrc = new Map<string, CollectedImage>();
  const usedNames = new Set<string>();
  for (const element of design.elements) {
    if (element.type !== "image" || !element.src) continue;
    let item = bySrc.get(element.src);
    if (!item) {
      const rawName = (element.fileName || "image").replace(/\.[^.]+$/, "");
      const base = slugifyName(rawName, "image");
      let name = base;
      let index = 2;
      while (usedNames.has(name.toLowerCase())) {
        name = `${base}-${index}`;
        index += 1;
      }
      usedNames.add(name.toLowerCase());
      item = { src: element.src, fileName: `${name}.png`, path: `images/${name}.png`, usedBy: [] };
      bySrc.set(element.src, item);
    }
    item.usedBy.push(element.id);
  }
  return Array.from(bySrc.values());
}

const BACKGROUND_LABELS: Record<string, string> = {
  chest: "классический сундук Minecraft",
  dark: "тёмная панель",
  light: "светлая панель",
  custom: "сплошной цвет",
  transparent: "прозрачный фон",
  image: "картинка-фон",
};

function backgroundLabel(design: GuiDesign): string {
  const { style, color } = design.background;
  const label = BACKGROUND_LABELS[style] ?? style;
  if (style === "custom" || style === "dark" || style === "light") return `${label} (${color})`;
  if (style === "image") return `${label} (background)`;
  return label;
}

function elementColors(element: GuiElement): string[] {
  const colors: string[] = [];
  if (element.type === "text" && element.color) colors.push(element.color);
  if (element.type === "shape") {
    if (element.fill && (element.fillAlpha ?? 1) > 0) colors.push(element.fill);
    if (element.border && (element.borderWidth ?? 0) > 0) colors.push(element.border);
  }
  return colors;
}

function visibleElements(design: GuiDesign): GuiElement[] {
  return design.elements.filter((element) => element.visible);
}

function slotText(design: GuiDesign, element: GuiElement): string | null {
  const slot = slotOfElement(design, element);
  if (!slot) return null;
  return `слот ${slot.index} (col ${slot.col}, row ${slot.row})`;
}

function elementToSpec(
  design: GuiDesign,
  element: GuiElement,
  images: CollectedImage[],
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: element.id,
    type: element.type,
    name: element.name,
    x: element.x,
    y: element.y,
    w: element.w,
    h: element.h,
    opacity: element.opacity,
    visible: element.visible,
    locked: element.locked,
  };
  const slot = slotOfElement(design, element);
  if (slot) base.slot = { col: slot.col, row: slot.row, index: slot.index };

  if (element.type === "text") {
    base.text = element.text ?? "";
    base.legacyText = toLegacyText(element);
    base.fontSize = element.fontSize ?? 8;
    base.color = element.color ?? "#ffffff";
    base.mcColorCode = hexToMcCode(element.color ?? "#ffffff");
    base.bold = element.bold === true;
    base.italic = false;
    base.shadow = element.shadow !== false;
    base.align = element.align ?? "left";
  } else if (element.type === "shape") {
    base.fill = element.fill ?? null;
    base.fillAlpha = element.fillAlpha ?? 1;
    base.border = element.border ?? null;
    base.borderWidth = element.borderWidth ?? 0;
  } else if (element.type === "image") {
    const image = images.find((item) => item.src === element.src);
    base.image = image?.path ?? null;
    base.fileName = element.fileName ?? null;
  } else if (element.type === "item") {
    const iconId = element.itemId ?? "STONE";
    base.material = bukkitMaterial(iconId);
    base.iconId = iconId;
    if (isCustomItem(iconId)) base.customIcon = true;
    base.label = element.label ?? element.name;
    base.legacyLabel = /(?:&|§)[0-9a-fk-or]/i.test(element.label ?? "")
      ? element.label
      : `&f${element.label ?? element.name}`;
  }
  return base;
}

function buildJsonSpec(design: GuiDesign, options: GuiExportOptions, images: CollectedImage[]): Record<string, unknown> {
  const visible = visibleElements(design);
  return {
    format: "mc-ide.gui/v1",
    generator: "mc-ide — GUI-студия",
    name: design.name,
    title: design.title,
    canvas: {
      width: design.width,
      height: design.height,
      background: {
        style: design.background.style,
        color: design.background.color,
        image: design.background.style === "image" ? "background.png (указать файл ресурспака)" : null,
      },
    },
    slots: {
      enabled: design.slots.enabled,
      cols: design.slots.cols,
      rows: design.slots.rows,
      originX: design.slots.originX,
      originY: design.slots.originY,
      pitch: design.slots.pitch,
      itemSize: 16,
    },
    java: {
      package: options.packageName,
      className: options.className,
      file: javaFilePath(options),
    },
    elements: design.elements.map((element) => elementToSpec(design, element, images)),
    hiddenElements: design.elements.length - visible.length,
    assets: images.map((image) => ({ file: image.path, usedBy: image.usedBy })),
    resourcePack: {
      namespace: options.namespace,
      packFormat: 34,
      texture: `resourcepack/assets/${options.namespace}/textures/gui/${slugifyName(design.name)}.png`,
    },
  };
}

function javaFilePath(options: GuiExportOptions): string {
  return `src/main/java/${options.packageName.split(".").join("/")}/${options.className}.java`;
}

function describeElement(design: GuiDesign, element: GuiElement, images: CollectedImage[]): string {
  const rect = `x=${element.x}, y=${element.y}, w=${element.w}, h=${element.h}`;
  const titleElement = findTitleElement(design);
  const isTitle = titleElement?.id === element.id;
  if (element.type === "text") {
    const parts = [
      `текст «${(element.text ?? "").replace(/\n/g, " / ")}»`,
      `цвет ${element.color ?? "#ffffff"} (&${hexToMcCode(element.color ?? "#ffffff")})`,
      `${element.fontSize ?? 8}px`,
    ];
    if (element.bold) parts.push("жирный");
    if (element.shadow !== false) parts.push("с тенью");
    const align = element.align ?? "left";
    parts.push(`выравнивание: ${align === "center" ? "по центру" : align === "right" ? "справа" : "слева"}`);
    if (isTitle) parts.push("заголовок окна (Inventory title)");
    const slot = slotText(design, element);
    if (slot) parts.push(`внутри ${slot} — может стать строкой lore предмета`);
    return `**${element.name}** (\`text\`) — ${rect}; ${parts.join("; ")}`;
  }
  if (element.type === "item") {
    const slot = slotOfElement(design, element);
    const parts = [
      `предмет ${itemMaterialNote(element.itemId ?? "STONE")}`,
      slot ? `слот ${slot.index} (col ${slot.col}, row ${slot.row})` : "вне сетки слотов",
      `подпись «${element.label ?? element.name}»`,
    ];
    return `**${element.name}** (\`item\`) — ${rect}; ${parts.join("; ")}`;
  }
  if (element.type === "image") {
    const image = images.find((item) => item.src === element.src);
    const parts = [`файл \`${image?.path ?? "images/image.png"}\``];
    if (element.opacity < 1) parts.push(`прозрачность ${Math.round(element.opacity * 100)}%`);
    return `**${element.name}** (\`image\`) — ${rect}; ${parts.join("; ")}`;
  }
  const parts: string[] = [];
  if (element.fill && (element.fillAlpha ?? 1) > 0) {
    const alpha = element.fillAlpha ?? 1;
    parts.push(`заливка ${element.fill}${alpha < 1 ? ` (непрозрачность ${Math.round(alpha * 100)}%)` : ""}`);
  } else {
    parts.push("без заливки");
  }
  if (element.border && (element.borderWidth ?? 0) > 0) {
    parts.push(`рамка ${element.border}, ${element.borderWidth}px`);
  } else {
    parts.push("без рамки");
  }
  const slot = slotText(design, element);
  if (slot) parts.push(`внутри ${slot}`);
  return `**${element.name}** (\`shape\`) — ${rect}; ${parts.join("; ")}`;
}

function buildDescription(design: GuiDesign, options: GuiExportOptions, images: CollectedImage[]): string {
  const visible = visibleElements(design);
  const hidden = design.elements.length - visible.length;
  const titleElement = findTitleElement(design);
  const titleLegacy = titleElement ? toLegacyText(titleElement) : `&f${design.title}`;
  const textureName = slugifyName(design.name);
  const palette = new Set<string>();
  if (design.background.style === "custom" || design.background.style === "dark" || design.background.style === "light") {
    palette.add(design.background.color);
  }
  for (const element of visible) {
    for (const color of elementColors(element)) palette.add(color.toUpperCase());
  }

  const lines: string[] = [];
  lines.push(`# GUI «${design.title}»`);
  lines.push("");
  lines.push("Описание интерфейса Minecraft, собранного в mc-ide (GUI-студия).");
  lines.push("Используй его как техническое задание: координаты в пикселях отсчитываются от левого верхнего угла холста, слои перечислены снизу вверх.");
  lines.push("");
  lines.push("## Параметры");
  lines.push("");
  lines.push(`- Имя интерфейса: \`${design.name}\``);
  lines.push(`- Заголовок окна: «${design.title}» (в Java: \`${titleLegacy}\`)`);
  lines.push(`- Холст: ${design.width} × ${design.height} px`);
  lines.push(`- Фон: ${backgroundLabel(design)}`);
  if (design.slots.enabled) {
    lines.push(
      `- Сетка слотов: ${design.slots.cols} × ${design.slots.rows} (начало ${design.slots.originX};${design.slots.originY}, шаг ${design.slots.pitch} px, предмет 16×16 px)`,
    );
  } else {
    lines.push("- Сетка слотов: выключена (свободный холст, произвольная отрисовка)");
  }
  if (palette.size > 0) {
    lines.push(`- Используемые цвета: ${Array.from(palette).map((color) => `${color} (&${hexToMcCode(color)})`).join(", ")}`);
  }
  lines.push("");
  lines.push("## Слои (снизу вверх)");
  lines.push("");
  if (visible.length === 0) {
    lines.push("_Слоёв нет — интерфейс состоит только из фона и рисунка._");
  } else {
    visible.forEach((element, index) => {
      lines.push(`${index + 1}. ${describeElement(design, element, images)}`);
    });
  }
  if (hidden > 0) {
    lines.push("");
    lines.push(`_Скрытых слоёв: ${hidden} — в экспорт кода они не входят._`);
  }
  lines.push("");
  lines.push("## Java-интеграция");
  lines.push("");
  lines.push(`- Пакет: \`${options.packageName}\``);
  lines.push(`- Класс: \`${options.className}\``);
  lines.push(`- Файл: \`${javaFilePath(options)}\``);
  if (design.slots.enabled) {
    lines.push("- Создание меню: `Bukkit.createInventory`, клики отменяются, обработчик — `handleClick(Player, int slot)`.");
    lines.push("- Подключение: вызовите `" + options.className + ".register(plugin)` в `onEnable()` вашего плагина.");
  } else {
    lines.push("- Слоты отключены: это кастомная отрисовка, для игры понадобится ресурспак или клиентский мод; в Java-классе — координаты слоёв.");
  }
  lines.push("");
  lines.push("## Файлы архива");
  lines.push("");
  lines.push("- `README.md` — это описание вместе с JSON-схемой и Java-кодом");
  lines.push("- `gui.json` — полная схема интерфейса в JSON");
  lines.push("- `preview.png` — итоговое превью (фон + рисунок + слои)");
  lines.push("- `texture.png` — фон и рисунок без слоёв (текстура для ресурспака)");
  lines.push(`- \`${javaFilePath(options)}\` — сгенерированный Java-класс`);
  lines.push(
    `- \`resourcepack/assets/${options.namespace}/textures/gui/${textureName}.png\` — текстура в структуре ресурспака (pack_format 34)`,
  );
  for (const image of images) {
    lines.push(`- \`${image.path}\` — картинка слоя (также лежит в \`resourcepack/assets/${options.namespace}/textures/gui/${image.fileName}\`)`);
  }
  return lines.join("\n");
}

function collectItemRows(design: GuiDesign): {
  rows: Array<{ slot: number; material: string; label: string; lore: string[] }>;
  unslotted: GuiElement[];
} {
  const visible = visibleElements(design);
  const texts = visible.filter((element) => element.type === "text");
  const bySlot = new Map<number, { slot: number; material: string; label: string; lore: string[] }>();
  const unslotted: GuiElement[] = [];
  for (const element of visible) {
    if (element.type !== "item") continue;
    const slot = slotOfElement(design, element);
    if (!slot) {
      unslotted.push(element);
      continue;
    }
    const label = element.label ?? element.name;
    const lore = texts
      .filter((text) => slotOfElement(design, text)?.index === slot.index)
      .map((text) => toLegacyText(text));
    // Верхний предмет в том же слоте перекрывает нижний — как в игре.
    bySlot.set(slot.index, {
      slot: slot.index,
      material: bukkitMaterial(element.itemId ?? "STONE"),
      label,
      lore,
    });
  }
  const rows = Array.from(bySlot.values()).sort((a, b) => a.slot - b.slot);
  return { rows, unslotted };
}

function layerComment(design: GuiDesign, element: GuiElement, titleId: string | null): string {
  const rect = `(${element.x}, ${element.y}) ${element.w}×${element.h}`;
  if (element.type === "text") {
    const role = element.id === titleId ? " — заголовок окна" : "";
    return `[text] ${element.name}: «${commentSafe(element.text ?? "")}» @ ${rect}, цвет ${element.color ?? "#ffffff"}, ${element.fontSize ?? 8}px${role}`;
  }
  if (element.type === "item") {
    const slot = slotOfElement(design, element);
    const where = slot ? `слот ${slot.index} (col ${slot.col}, row ${slot.row})` : "вне сетки слотов";
    return `[item] ${element.name}: ${itemMaterialNote(element.itemId ?? "STONE")} → ${where}, подпись «${commentSafe(element.label ?? element.name)}»`;
  }
  if (element.type === "image") {
    return `[image] ${element.name}: ${commentSafe(element.fileName ?? "image.png")} @ ${rect} — оформление, накладывается ресурспаком/клиентом`;
  }
  const fill = element.fill && (element.fillAlpha ?? 1) > 0 ? `заливка ${element.fill}` : "без заливки";
  const border = element.border && (element.borderWidth ?? 0) > 0 ? `, рамка ${element.border} ${element.borderWidth}px` : "";
  return `[shape] ${element.name}: ${rect}, ${fill}${border} — оформление`;
}

function generateJava(design: GuiDesign, options: GuiExportOptions, images: CollectedImage[]): string {
  const visible = visibleElements(design);
  const titleElement = findTitleElement(design);
  const titleId = titleElement?.id ?? null;
  const titleLegacy = titleElement ? toLegacyText(titleElement) : `&f${design.title}`;
  const layerComments = visible.length
    ? visible.map((element) => ` * - ${commentSafe(layerComment(design, element, titleId))}`)
    : [" * - (видимых слоёв нет)"];

  if (!design.slots.enabled) {
    const lines: string[] = [];
    lines.push(`package ${options.packageName};`);
    lines.push("");
    lines.push("/**");
    lines.push(` * Кастомный GUI «${commentSafe(design.title)}» (${commentSafe(design.name)}).`);
    lines.push(" * Сгенерировано в mc-ide, GUI-студия.");
    lines.push(" *");
    lines.push(` * Холст: ${design.width} × ${design.height} px, фон: ${commentSafe(backgroundLabel(design))}.`);
    lines.push(" * Сетка слотов отключена: это произвольная отрисовка, а не сундук-инвентарь.");
    lines.push(" * Для показа в игре понадобится ресурспак или клиентский мод;");
    lines.push(" * ниже — заголовок и координаты слоёв для реализации.");
    lines.push(" *");
    lines.push(" * Слои (снизу вверх):");
    lines.push(...layerComments);
    lines.push(" */");
    lines.push(`public final class ${options.className} {`);
    lines.push("");
    lines.push(`    public static final String TITLE = "${javaString(titleLegacy)}";`);
    lines.push(`    public static final int CANVAS_WIDTH = ${design.width};`);
    lines.push(`    public static final int CANVAS_HEIGHT = ${design.height};`);
    lines.push("");
    lines.push("    // Координаты слоёв в пикселях холста: (x, y, w, h).");
    for (const element of visible) {
      const constName = element.name
        .replace(/[^A-Za-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .toUpperCase();
      lines.push(
        `    // ${commentSafe(element.name)} (${element.type}): ${element.x}, ${element.y}, ${element.w}, ${element.h}` +
          (constName ? ` — ${constName}` : ""),
      );
    }
    lines.push("");
    lines.push(`    private ${options.className}() {`);
    lines.push("    }");
    lines.push("}");
    lines.push("");
    return lines.join("\n");
  }

  const rows = Math.max(1, Math.min(9, Math.round(design.slots.rows)));
  const size = rows * 9;
  const { rows: itemRows, unslotted } = collectItemRows(design);
  const textureName = slugifyName(design.name);

  const fillLines: string[] = [];
  if (itemRows.length === 0) {
    fillLines.push("        // Предметы не добавлены — разместите их в GUI-студии.");
  }
  for (const row of itemRows) {
    const lore = row.lore.length > 0 ? `List.of(${row.lore.map((line) => `"${javaString(line)}"`).join(", ")})` : "List.of()";
    fillLines.push(
      `        inventory.setItem(${row.slot}, item(Material.${row.material}, "${javaString(row.label)}", ${lore}));`,
    );
  }
  for (const element of unslotted) {
    fillLines.push(
      `        // Вне сетки слотов: «${commentSafe(element.name)}» (${element.x}, ${element.y}) — Material.${bukkitMaterial(element.itemId ?? "STONE")}`,
    );
  }

  const clickLines: string[] = [];
  for (const row of itemRows) {
    clickLines.push(`            case ${row.slot} -> { // ${commentSafe(row.label)}`);
    clickLines.push(`                // TODO: действие при клике для «${commentSafe(row.label)}»`);
    clickLines.push("            }");
  }

  const lines: string[] = [];
  lines.push(`package ${options.packageName};`);
  lines.push("");
  lines.push("import org.bukkit.Bukkit;");
  lines.push("import org.bukkit.ChatColor;");
  lines.push("import org.bukkit.Material;");
  lines.push("import org.bukkit.entity.Player;");
  lines.push("import org.bukkit.event.EventHandler;");
  lines.push("import org.bukkit.event.Listener;");
  lines.push("import org.bukkit.event.inventory.InventoryClickEvent;");
  lines.push("import org.bukkit.inventory.Inventory;");
  lines.push("import org.bukkit.inventory.InventoryHolder;");
  lines.push("import org.bukkit.inventory.ItemStack;");
  lines.push("import org.bukkit.inventory.meta.ItemMeta;");
  lines.push("import org.bukkit.plugin.java.JavaPlugin;");
  lines.push("");
  lines.push("import java.util.ArrayList;");
  lines.push("import java.util.List;");
  lines.push("");
  lines.push("/**");
  lines.push(` * GUI «${commentSafe(design.title)}» (${commentSafe(design.name)}).`);
  lines.push(" * Сгенерировано в mc-ide, GUI-студия.");
  lines.push(" *");
  lines.push(` * Холст: ${design.width} × ${design.height} px, фон: ${commentSafe(backgroundLabel(design))}.`);
  lines.push(` * Инвентарь: ${rows} × 9 = ${size} слотов (начало ${design.slots.originX};${design.slots.originY}, шаг ${design.slots.pitch} px).`);
  lines.push(` * Текстура для ресурспака: resourcepack/assets/${options.namespace}/textures/gui/${textureName}.png`);
  if (images.length > 0) {
    lines.push(` * Дополнительные картинки: ${images.map((image) => image.path).join(", ")}`);
  }
  lines.push(" *");
  lines.push(" * Слои (снизу вверх):");
  lines.push(...layerComments);
  lines.push(" */");
  lines.push(`public final class ${options.className} implements InventoryHolder, Listener {`);
  lines.push("");
  lines.push(`    public static final String TITLE = ChatColor.translateAlternateColorCodes('&', "${javaString(titleLegacy)}");`);
  lines.push(`    public static final int ROWS = ${rows};`);
  lines.push("    public static final int SIZE = ROWS * 9;");
  lines.push("");
  lines.push("    private final JavaPlugin plugin;");
  lines.push("    private Inventory inventory;");
  lines.push("");
  lines.push(`    public ${options.className}(JavaPlugin plugin) {`);
  lines.push("        this.plugin = plugin;");
  lines.push("    }");
  lines.push("");
  lines.push("    /** Открыть меню игроку. */");
  lines.push("    public void open(Player player) {");
  lines.push("        this.inventory = Bukkit.createInventory(this, SIZE, TITLE);");
  lines.push("        fill(this.inventory);");
  lines.push("        player.openInventory(this.inventory);");
  lines.push("    }");
  lines.push("");
  lines.push("    @Override");
  lines.push("    public Inventory getInventory() {");
  lines.push("        return inventory;");
  lines.push("    }");
  lines.push("");
  lines.push("    private void fill(Inventory inventory) {");
  lines.push(...fillLines);
  lines.push("    }");
  lines.push("");
  lines.push("    private ItemStack item(Material material, String name, List<String> lore) {");
  lines.push("        ItemStack stack = new ItemStack(material);");
  lines.push("        ItemMeta meta = stack.getItemMeta();");
  lines.push("        if (meta != null) {");
  lines.push("            if (name != null && !name.isEmpty()) {");
  lines.push("                meta.setDisplayName(ChatColor.translateAlternateColorCodes('&', name));");
  lines.push("            }");
  lines.push("            if (!lore.isEmpty()) {");
  lines.push("                List<String> colored = new ArrayList<>();");
  lines.push("                for (String line : lore) {");
  lines.push("                    colored.add(ChatColor.translateAlternateColorCodes('&', line));");
  lines.push("                }");
  lines.push("                meta.setLore(colored);");
  lines.push("            }");
  lines.push("            stack.setItemMeta(meta);");
  lines.push("        }");
  lines.push("        return stack;");
  lines.push("    }");
  lines.push("");
  lines.push("    @EventHandler");
  lines.push("    public void onInventoryClick(InventoryClickEvent event) {");
  lines.push(`        if (!(event.getInventory().getHolder() instanceof ${options.className})) {`);
  lines.push("            return;");
  lines.push("        }");
  lines.push("        event.setCancelled(true);");
  lines.push("        if (!(event.getWhoClicked() instanceof Player player)) {");
  lines.push("            return;");
  lines.push("        }");
  lines.push("        int slot = event.getRawSlot();");
  lines.push("        if (slot < 0 || slot >= SIZE) {");
  lines.push("            return;");
  lines.push("        }");
  lines.push("        handleClick(player, slot);");
  lines.push("    }");
  lines.push("");
  lines.push("    private void handleClick(Player player, int slot) {");
  lines.push("        switch (slot) {");
  lines.push(...clickLines);
  lines.push("            default -> { }");
  lines.push("        }");
  lines.push("    }");
  lines.push("");
  lines.push("    /** Зарегистрировать обработчик кликов. Вызовите в onEnable() вашего плагина. */");
  lines.push("    public static void register(JavaPlugin plugin) {");
  lines.push(`        Bukkit.getPluginManager().registerEvents(new ${options.className}(plugin), plugin);`);
  lines.push("    }");
  lines.push("}");
  lines.push("");
  return lines.join("\n");
}

/** Собрать все текстовые экспорты разом. */
export function buildGuiExport(design: GuiDesign, rawOptions?: Partial<GuiExportOptions>): GuiExport {
  const options = normalizeOptions(rawOptions, design);
  const images = collectImages(design);
  const spec = buildJsonSpec(design, options, images);
  const json = JSON.stringify(spec, null, 2);
  const java = generateJava(design, options, images);
  const description = buildDescription(design, options, images);
  const prompt = [
    description,
    "",
    "## JSON-схема",
    "",
    "```json",
    json,
    "```",
    "",
    "## Java-код",
    "",
    "```java",
    java,
    "```",
    "",
  ].join("\n");
  return {
    options,
    images,
    textureName: slugifyName(design.name),
    javaFile: javaFilePath(options),
    json,
    java,
    description,
    prompt,
  };
}

/** Файлы ZIP-архива. PNG передаются как base64 (без префикса data:). */
export function buildZipFiles(
  design: GuiDesign,
  exported: GuiExport,
  assets: {
    previewPng: string;
    texturePng: string;
    images: Array<{ path: string; dataUrl: string }>;
  },
): Array<{ path: string; content: string; encoding: "utf8" | "base64" }> {
  const files: Array<{ path: string; content: string; encoding: "utf8" | "base64" }> = [];
  const strip = (dataUrl: string) => dataUrl.slice(dataUrl.indexOf(",") + 1);
  const { options, textureName } = exported;

  files.push({ path: "README.md", content: exported.prompt, encoding: "utf8" });
  files.push({ path: "gui.json", content: exported.json, encoding: "utf8" });
  files.push({ path: "preview.png", content: strip(assets.previewPng), encoding: "base64" });
  files.push({ path: "texture.png", content: strip(assets.texturePng), encoding: "base64" });
  files.push({ path: exported.javaFile, content: exported.java, encoding: "utf8" });
  files.push({
    path: "resourcepack/pack.mcmeta",
    content: `${JSON.stringify(
      {
        pack: {
          pack_format: 34,
          description: `GUI «${design.title}» — ${design.name} (mc-ide)`,
        },
      },
      null,
      2,
    )}\n`,
    encoding: "utf8",
  });
  files.push({
    path: `resourcepack/assets/${options.namespace}/textures/gui/${textureName}.png`,
    content: strip(assets.texturePng),
    encoding: "base64",
  });
  for (const image of assets.images) {
    const content = strip(image.dataUrl);
    files.push({ path: image.path, content, encoding: "base64" });
    const name = image.path.split("/").pop() ?? "image.png";
    files.push({
      path: `resourcepack/assets/${options.namespace}/textures/gui/${name}`,
      content,
      encoding: "base64",
    });
  }
  return files;
}
