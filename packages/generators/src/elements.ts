/**
 * Лёгкое создание блоков и предметов — как в MCreator, только без своего
 * редактора моделей: на выбранное имя генератор кладёт Java-класс с
 * регистрацией, модели, текстуру-заглушку, таблицу выпадения и записи
 * в lang.
 *
 * Поддерживаются Fabric и NeoForge. Один элемент — один отдельный класс,
 * ничего уже сгенерированного править не нужно, повторное создание того
 * же имени невозможно (все целевые файлы проверяются на существование).
 *
 * Fabric: класс реализует ModInitializer и добавляется точкой входа в
 * fabric.mod.json.
 *
 * NeoForge: регистрация идёт событиями. Класс помечается аннотацией
 * @EventBusSubscriber, и загрузчик сам подписывает его статические
 * методы: RegisterEvent регистрирует блок/предмет, а
 * BuildCreativeModeTabContentsEvent добавляет элемент в ванильную
 * вкладку творчества. Главный класс мода при этом не правится.
 */
import { mkdir, readFile, readdir, writeFile, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { deflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { identifierRefFor, TRANSLITERATION, type ElementSpec } from "@mc-ide/core";
import { javaString } from "./common.js";

export type ElementKind = "block" | "item";

export class ElementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ElementError";
  }
}

export type CreateElementOptions = {
  projectDir: string;
  /** Из манифеста проекта. */
  modId: string;
  basePackage: string;
  gameVersion: string;
  kind: ElementKind;
  /** Имя реестра: snake_case, [a-z][a-z0-9_]* */
  name: string;
  /** Свойства из диалога создания. */
  spec?: ElementSpec;
  /**
   * Перезаписать файлы, если элемент уже существует. Нужно редактированию
   * из библиотеки: имя и пакет не меняются, меняются только свойства,
   * поэтому все целевые файлы пересоздаются заново. Проверка на дубль
   * отключается, но lang и fabric.mod.json всё равно сливаются, а не
   * заменяются.
   */
  overwrite?: boolean;
};

export type CreateElementResult = {
  /** Пути созданных файлов, от корня проекта. */
  created: string[];
};

const NAME_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
const JAVA_KEYWORDS = new Set([
  "abstract", "assert", "boolean", "break", "byte", "case", "catch", "char",
  "class", "const", "continue", "default", "do", "double", "else", "enum",
  "extends", "final", "finally", "float", "for", "goto", "if", "implements",
  "import", "instanceof", "int", "interface", "long", "native", "new",
  "package", "private", "protected", "public", "return", "short", "static",
  "strictfp", "super", "switch", "synchronized", "this", "throw", "throws",
  "transient", "try", "void", "volatile", "while", "true", "false", "null",
]);

function versionParts(gameVersion: string): [number, number, number] {
  const parts = gameVersion.split(".").map((p) => Number.parseInt(p, 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

function versionAtLeast(gameVersion: string, major: number, minor: number, patch = 0): boolean {
  const [a, b, c] = versionParts(gameVersion);
  if (a !== major) return a > major;
  if (b !== minor) return b > minor;
  return c >= patch;
}

function pascalCase(name: string): string {
  return name
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function constantCase(name: string): string {
  return name.toUpperCase();
}

/** Имя Java-класса элемента: выделено, чтобы генератор вкладок и сам
 * элемент называли класс одинаково. */
function elementClassName(name: string): string {
  const base = `${pascalCase(name)}Element`;
  if (base === "" || JAVA_KEYWORDS.has(pascalCase(name))) {
    return `Mod${pascalCase(name)}Element`;
  }
  return base;
}

/**
 * Своя вкладка живёт в общем классе ModTabs, поэтому её идентификатор
 * выводится из названия вкладки, а не из имени элемента. Название —
 * свободный текст (часто кириллица), поэтому нужно превращать его
 * в допустимый путь ресурса: транслитерация, затем чистка.
 *
 * Если после чистки ничего не осталось (например, вкладка из эмодзи),
 * берём детерминированный хэш — главный свойство идентификатора,
 * чтобы повторная генерация не меняла id в реестре.
 */
function tabIdentifier(tabName: string): string {
  let slug = "";
  for (const char of tabName.toLowerCase()) {
    const translit = TRANSLITERATION[char];
    if (translit !== undefined) slug += translit;
    else if (/[a-z0-9]/.test(char)) slug += char;
    else if (/[\s\-_.]/.test(char)) slug += "_";
    // Прочие символы (эмодзи, знаки препинания) просто выпадают.
  }
  slug = slug.replace(/_+/g, "_").replace(/^_|_$/g, "");
  return slug || `tab_${createHash("sha1").update(tabName).digest("hex").slice(0, 8)}`;
}

// Таблица транслитерации живёт в @mc-ide/core: там же подсказки имени
// проекта в мастере используют её, чтобы папка и вкладка назывались
// одинаково. Своя копия здесь означала бы два источника истины.

export async function createFabricElement(
  options: CreateElementOptions,
): Promise<CreateElementResult> {
  return createElement(options, "fabric");
}

/**
 * NeoForge-версия: тот же набор файлов и ресурсов, но Java-класс
 * регистрируется событиями NeoForge, а не точкой входа Fabric.
 */
export async function createNeoForgeElement(
  options: CreateElementOptions,
): Promise<CreateElementResult> {
  return createElement(options, "neoforge");
}

type ElementLoader = "fabric" | "neoforge";

/**
 * Общая часть создания элемента: проверки, ресурсы, lang, mineable,
 * пересборка ModTabs. Отличается только Java-класс и то, как класс
 * попадает в мод: у Fabric — записью точки входа в fabric.mod.json,
 * у NeoForge классы находит сканер загрузчика по аннотации.
 */
async function createElement(
  options: CreateElementOptions,
  loader: ElementLoader,
): Promise<CreateElementResult> {
  const { projectDir, modId, basePackage, gameVersion, kind, name } = options;
  const spec: ElementSpec = options.spec ?? {};

  if (!NAME_PATTERN.test(name)) {
    throw new ElementError(
      "Имя реестра: строчные латинские буквы, цифры и подчёркивание, начинается с буквы (например, coal_brick).",
    );
  }
  if (spec.textureDataUrl !== undefined && !spec.textureDataUrl.startsWith("data:image/png;base64,")) {
    throw new ElementError("Текстура должна быть PNG в виде data: URL.");
  }

  const className = elementClassName(name);
  const constName = constantCase(name);
  const guiName = spec.displayName?.trim() || pascalCase(name);

  // Проверка коллизий до записи: элементы атомарны — либо все файлы,
  // либо ничего.
  const resourcesDir = join(projectDir, "src", "main", "resources");
  const assetsDir = join(resourcesDir, "assets", modId);
  const javaPath = join(
    projectDir,
    "src",
    "main",
    "java",
    ...basePackage.split("."),
    "elements",
    `${className}.java`,
  );
  const created: string[] = [];

  const java =
    kind === "block"
      ? loader === "fabric"
        ? blockJava(
            basePackage,
            identifierRefFor(gameVersion),
            elementIdExpr(gameVersion, modId, name),
            constName,
            className,
            name,
            spec,
            gameVersion,
          )
        : neoforgeBlockJava(basePackage, modId, gameVersion, className, constName, name, spec)
      : loader === "fabric"
        ? itemJava(
            basePackage,
            identifierRefFor(gameVersion),
            elementIdExpr(gameVersion, modId, name),
            constName,
            className,
            name,
            spec,
            gameVersion,
          )
        : neoforgeItemJava(basePackage, modId, gameVersion, className, constName, name, spec);

  const targets: { path: string; content: Buffer | string }[] = [
    { path: javaPath, content: java },
    ...buildResourceTargets({ projectDir, modId, gameVersion, kind, name, spec }),
  ];

  for (const target of targets) {
    if (!options.overwrite && (await exists(target.path))) {
      throw new ElementError(
        `Файл уже существует: ${target.path.slice(projectDir.length + 1)}. Элемент «${name}» уже создавали?`,
      );
    }
  }

  // lang и fabric.mod.json правятся, а не создаются: их содержимое —
  // объединение существующего и добавленного. Ключ itemGroup уже записан
  // генератором проекта — перезаписывать его именем элемента нельзя.
  const langEdits: Record<string, string> = {};
  if (kind === "block") {
    langEdits[`block.${modId}.${name}`] = guiName;
    langEdits[`item.${modId}.${name}`] = guiName;
  } else {
    langEdits[`item.${modId}.${name}`] = guiName;
  }
  const langPath = join(assetsDir, "lang", "en_us.json");
  await mergeJson(langPath, langEdits);
  created.push(rel(projectDir, langPath));

  // Точка входа fabric.mod.json — только у Fabric: классы NeoForge
  // находит сканер загрузчика по аннотации @EventBusSubscriber.
  if (loader === "fabric") {
    const modJsonPath = join(resourcesDir, "fabric.mod.json");
    await mergeEntrypoint(modJsonPath, `${basePackage}.elements.${className}`);
    created.push(rel(projectDir, modJsonPath));
  }

  // Инструмент быстрого разрушения — ванильный тег mineable: выбранный
  // инструмент ломает блок быстро без единой строчки Java. Файл общий
  // для всех блоков мода, поэтому сливается, а не создаётся.
  if (kind === "block") {
    const tagsDir = versionAtLeast(gameVersion, 1, 21, 2) ? "tags/block" : "tags/blocks";
    const mineableDir = join(resourcesDir, "data", "minecraft", tagsDir, "mineable");
    if (options.overwrite) {
      // При редактировании инструмент мог измениться, а старая запись
      // в теге — нет: вычищаем id из всех тегов инструментов, прежде
      // чем добавить в актуальный.
      for (const toolName of ["pickaxe", "axe", "shovel", "hoe"]) {
        await removeTagValue(join(mineableDir, `${toolName}.json`), `${modId}:${name}`);
      }
    }
    if (spec.tool) {
      const tagPath = join(mineableDir, `${spec.tool}.json`);
      await mergeTagValues(tagPath, `${modId}:${name}`);
      created.push(rel(projectDir, tagPath));
    }
  }

  for (const target of targets) {
    // Каталоги могут отсутствовать и в свежесозданном проекте, и если
    // структуры файлов пользователь удалял руками.
    await mkdir(dirname(target.path), { recursive: true });
    await writeFile(target.path, target.content);
    created.push(rel(projectDir, target.path));
  }

  // Свои вкладки живут в общем классе ModTabs: одна вкладка на название
  // создаётся ровно один раз и объединяет все элементы с этим названием.
  // Пересобираем его после записи класса элемента — ссылки в displayItems
  // должны указывать на уже существующие классы.
  const modTabs =
    loader === "fabric"
      ? await writeModTabs({ projectDir, basePackage, modId, gameVersion }, { name, kind, spec })
      : await writeNeoForgeModTabs({ projectDir, basePackage, modId, gameVersion }, { name, kind, spec });
  if (modTabs) created.push(rel(projectDir, modTabs));

  return { created };
}

/** Выражение, строящее id ресурса элемента в Java-коде. */
function elementIdExpr(gameVersion: string, modId: string, name: string): string {
  const id = identifierRefFor(gameVersion);
  return versionAtLeast(gameVersion, 1, 21)
    ? `${id.className}.fromNamespaceAndPath("${modId}", "${name}")`
    : `new ${id.className}("${modId}", "${name}")`;
}

/** id ванильной вкладки, либо null, если у элемента своя вкладка. */
function vanillaTabId(spec: ElementSpec): string | null {
  const ownTab = Boolean(spec.creativeTabName?.trim()) || spec.creativeTab === true;
  return ownTab ? null : (spec.vanillaTab ?? null);
}

/**
 * Ресурсная часть элемента: блокстейты, модели, текстура, определение
 * предмета (с 1.21.4 — assets/<modid>/items/) и таблица выпадения.
 * Одинакова для Fabric и NeoForge: с точки зрения игры ресурсы одни,
 * отличается только Java-класс, который их регистрирует.
 */
export function buildResourceTargets(ctx: {
  projectDir: string;
  modId: string;
  gameVersion: string;
  kind: ElementKind;
  name: string;
  spec: ElementSpec;
}): { path: string; content: Buffer | string }[] {
  const { projectDir, modId, gameVersion, kind, name } = ctx;
  const resourcesDir = join(projectDir, "src", "main", "resources");
  const assetsDir = join(resourcesDir, "assets", modId);
  const texture = ctx.spec.textureDataUrl
    ? Buffer.from(ctx.spec.textureDataUrl.slice("data:image/png;base64,".length), "base64")
    : placeholderPng(name);
  const targets: { path: string; content: Buffer | string }[] = [];

  // Модель из Blockbench — файлы пользователя, а не процедура:
  // сохранение элемента не должно заменять их куб-моделью и заглушкой.
  // Блокстейт, модель предметной формы и items.json пересоздаются
  // всегда: они только ссылаются на модель по имени ресурса.
  const imported = ctx.spec.modelSource === "blockbench";

  if (kind === "block") {
    if (!imported) {
      targets.push(
        {
          path: join(assetsDir, "models", "block", `${name}.json`),
          content: `${JSON.stringify(
            { parent: "minecraft:block/cube_all", textures: { all: `${modId}:block/${name}` } },
            null,
            2,
          )}\n`,
        },
        { path: join(assetsDir, "textures", "block", `${name}.png`), content: texture },
      );
    }
    targets.push({
      path: join(assetsDir, "blockstates", `${name}.json`),
      content: `${JSON.stringify(
        { variants: { "": { model: `${modId}:block/${name}` } } },
        null,
        2,
      )}\n`,
    });
    if (versionAtLeast(gameVersion, 1, 21, 4)) {
      // С 1.21.4 определение предмета переехало в assets/<modid>/items/.
      targets.push({
        path: join(assetsDir, "items", `${name}.json`),
        content: `${JSON.stringify(
          { model: { type: "minecraft:model", model: `${modId}:block/${name}` } },
          null,
          2,
        )}\n`,
      });
    } else {
      targets.push({
        path: join(assetsDir, "models", "item", `${name}.json`),
        content: `${JSON.stringify({ parent: `${modId}:block/${name}` }, null, 2)}\n`,
      });
    }
    targets.push({
      path: join(
        resourcesDir,
        "data",
        modId,
        versionAtLeast(gameVersion, 1, 21) ? "loot_table" : "loot_tables",
        "blocks",
        `${name}.json`,
      ),
      content: lootTable(modId, name),
    });
    return targets;
  }

  const itemParent = ctx.spec.model === "tool" ? "minecraft:item/handheld" : "minecraft:item/generated";
  if (!imported) {
    targets.push(
      {
        path: join(assetsDir, "models", "item", `${name}.json`),
        content: `${JSON.stringify(
          { parent: itemParent, textures: { layer0: `${modId}:item/${name}` } },
          null,
          2,
        )}\n`,
      },
      { path: join(assetsDir, "textures", "item", `${name}.png`), content: texture },
    );
  }
  if (versionAtLeast(gameVersion, 1, 21, 4)) {
    targets.push({
      path: join(assetsDir, "items", `${name}.json`),
      content: `${JSON.stringify(
        { model: { type: "minecraft:model", model: `${modId}:item/${name}` } },
        null,
        2,
      )}\n`,
    });
  }
  return targets;
}

/**
 * Java-класс блока с предметной формой.
 *
 * Регистрация — ванильная, без классов Fabric API: в необфусцированном
 * Loom зависимость fabric-api не выносит вложенные модули на compile
 * classpath (modImplementation там нет), и любой импорт из
 * net.fabricmc.fabric.api ломал бы сборку. Свойства из диалога
 * выражаются цепочкой BlockBehaviour.Properties и переопределениями
 * предметной формы.
 */
function blockJava(
  basePackage: string,
  id: { className: string; packageName: string },
  idExpr: string,
  constName: string,
  className: string,
  name: string,
  spec: ElementSpec,
  gameVersion: string,
): string {
  const blockProps = blockPropertiesChain(spec);
  const itemProps = itemPropertiesChain(spec, gameVersion);
  const needsOverrides =
    spec.glow === true ||
    (spec.destroySpeed ?? 1) !== 1 ||
    Boolean(spec.tooltip) ||
    itemProps.needsEnchantmentOverride;
  const ownTab = Boolean(spec.creativeTabName?.trim()) || spec.creativeTab === true;
  const vanillaTab = !ownTab && Boolean(spec.vanillaTab);
  const tab = tabCode(name, spec, `${constName}_ITEM`);
  // Своя вкладка из класса ушла в ModTabs, поэтому ItemStack и
  // Component здесь нужны только переопределениям предметной формы.
  const needsItemStack = needsOverrides;
  const itemInit = needsOverrides
    ? `new BlockItem(${constName}, ${itemProps.anonymous}) {\n${overrides(spec, gameVersion, 2, itemProps.needsEnchantmentOverride)}\n\t}`
    : `new BlockItem(${constName}, ${itemProps.simple})`;
  const oldTooltip = !versionAtLeast(gameVersion, 1, 21, 5);

  return [
    `package ${basePackage}.elements;`,
    "",
    `import ${id.packageName}.${id.className};`,
    "import net.fabricmc.api.ModInitializer;",
    "import net.minecraft.core.Registry;",
    "import net.minecraft.core.registries.BuiltInRegistries;",
    ...(needsItemStack ? ["import net.minecraft.network.chat.Component;"] : []),
    ...(needsItemStack ? ["import net.minecraft.world.item.ItemStack;"] : []),
    ...(needsOverrides ? ["import net.minecraft.world.item.TooltipFlag;"] : []),
    "import net.minecraft.world.item.BlockItem;",
    "import net.minecraft.world.item.Item;",
    ...(spec.rarity && spec.rarity !== "common" ? ["import net.minecraft.world.item.Rarity;"] : []),
    ...(vanillaTab
      ? [
          "import net.minecraft.world.item.CreativeModeTabs;",
          "import net.fabricmc.fabric.api.itemgroup.v1.ItemGroupEvents;",
        ]
      : []),
    ...(spec.tooltip && oldTooltip ? ["import net.minecraft.world.level.Level;"] : []),
    ...(spec.tooltip && oldTooltip ? ["import java.util.List;"] : []),
    ...(spec.tooltip && !oldTooltip
      ? ["import net.minecraft.world.item.component.TooltipDisplay;", "import java.util.function.Consumer;"]
      : []),
    "import net.minecraft.world.level.block.Block;",
    "import net.minecraft.world.level.block.SoundType;",
    "import net.minecraft.world.level.block.state.BlockBehaviour;",
    ...(needsOverrides ? ["import net.minecraft.world.level.block.state.BlockState;"] : []),
    "",
    `/** Элемент «${javaString(name)}»: блок и его предметная форма. */`,
    `public class ${className} implements ModInitializer {`,
    `\tpublic static final Block ${constName} = Registry.register(`,
    "\t\tBuiltInRegistries.BLOCK,",
    `\t\t${idExpr},`,
    `\t\tnew Block(${blockProps}));`,
    "",
    `\tpublic static final Item ${constName}_ITEM = Registry.register(`,
    "\t\tBuiltInRegistries.ITEM,",
    `\t\t${idExpr},`,
    `\t\t${itemInit});`,
    "",
    ...tab.fields,
    "\t@Override",
    "\tpublic void onInitialize() {",
    ...tab.init,
    "\t\t// Регистрация выполняется в статических полях.",
    ...(tab.init.length === 0
      ? ["\t\t// Без вкладки творчества предмет получить командой /give."]
      : []),
    "\t}",
    "}",
    "",
  ].join("\n");
}

/** Java-класс самостоятельного предмета. */
function itemJava(
  basePackage: string,
  id: { className: string; packageName: string },
  idExpr: string,
  constName: string,
  className: string,
  name: string,
  spec: ElementSpec,
  gameVersion: string,
): string {
  const props = itemPropertiesChain(spec, gameVersion);
  const needsOverrides =
    spec.glow === true ||
    (spec.destroySpeed ?? 1) !== 1 ||
    Boolean(spec.tooltip) ||
    props.needsEnchantmentOverride;
  const ownTab = Boolean(spec.creativeTabName?.trim()) || spec.creativeTab === true;
  const vanillaTab = !ownTab && Boolean(spec.vanillaTab);
  const tab = tabCode(name, spec, constName);
  // Как и в блоке: своя вкладка больше не требует ItemStack/Component
  // в классе элемента — она живёт в ModTabs.
  const needsItemStack = needsOverrides;
  const oldTooltip = !versionAtLeast(gameVersion, 1, 21, 5);
  const itemInit = needsOverrides
    ? `new Item(${props.anonymous}) {\n${overrides(spec, gameVersion, 2, props.needsEnchantmentOverride)}\n\t}`
    : `new Item(${props.simple})`;

  return [
    `package ${basePackage}.elements;`,
    "",
    `import ${id.packageName}.${id.className};`,
    "import net.fabricmc.api.ModInitializer;",
    "import net.minecraft.core.Registry;",
    "import net.minecraft.core.registries.BuiltInRegistries;",
    ...(needsItemStack ? ["import net.minecraft.network.chat.Component;"] : []),
    "import net.minecraft.world.item.Item;",
    ...(needsItemStack ? ["import net.minecraft.world.item.ItemStack;"] : []),
    ...(spec.rarity && spec.rarity !== "common" ? ["import net.minecraft.world.item.Rarity;"] : []),
    ...(vanillaTab
      ? [
          "import net.minecraft.world.item.CreativeModeTabs;",
          "import net.fabricmc.fabric.api.itemgroup.v1.ItemGroupEvents;",
        ]
      : []),
    ...(needsOverrides ? ["import net.minecraft.world.item.TooltipFlag;"] : []),
    ...(spec.tooltip && oldTooltip ? ["import net.minecraft.world.level.Level;"] : []),
    ...(needsOverrides ? ["import net.minecraft.world.level.block.state.BlockState;"] : []),
    ...(spec.tooltip && oldTooltip ? ["import java.util.List;"] : []),
    ...(spec.tooltip && !oldTooltip
      ? ["import net.minecraft.world.item.component.TooltipDisplay;", "import java.util.function.Consumer;"]
      : []),
    "",
    `/** Элемент «${javaString(name)}»: предмет. */`,
    `public class ${className} implements ModInitializer {`,
    `\tpublic static final Item ${constName} = Registry.register(`,
    "\t\tBuiltInRegistries.ITEM,",
    `\t\t${idExpr},`,
    `\t\t${itemInit});`,
    "",
    ...tab.fields,
    "\t@Override",
    "\tpublic void onInitialize() {",
    ...tab.init,
    "\t\t// Регистрация выполняется в статических полях.",
    ...(tab.init.length === 0
      ? ["\t\t// Без вкладки творчества предмет получить командой /give."]
      : []),
    "\t}",
    "}",
    "",
  ].join("\n");
}

/**
 * Java-класс блока с предметной формой для NeoForge.
 *
 * Регистрация — событиями NeoForge: аннотация @EventBusSubscriber
 * заставляет загрузчик сам подписать статические методы класса
 * (шина определяется типом события — IModBusEvent идёт на mod-шину),
 * поэтому править главный класс мода не нужно. RegisterEvent
 * регистрирует блок и предмет, BuildCreativeModeTabContentsEvent —
 * добавляет элемент в ванильную вкладку, если она выбрана. Свойства из
 * диалога выражаются цепочкой BlockBehaviour.Properties и
 * переопределениями предметной формы, как и в Fabric-версии.
 */
function neoforgeBlockJava(
  basePackage: string,
  modId: string,
  gameVersion: string,
  className: string,
  constName: string,
  name: string,
  spec: ElementSpec,
): string {
  const id = identifierRefFor(gameVersion);
  const idExpr = elementIdExpr(gameVersion, modId, name);
  const blockProps = blockPropertiesChain(spec);
  const itemProps = itemPropertiesChain(spec, gameVersion);
  const needsOverrides =
    spec.glow === true ||
    (spec.destroySpeed ?? 1) !== 1 ||
    Boolean(spec.tooltip) ||
    itemProps.needsEnchantmentOverride;
  const vanillaTab = vanillaTabId(spec);
  // ItemStack нужен ванильной вкладке и переопределениям предметной формы.
  const needsItemStack = needsOverrides || vanillaTab !== null;
  const itemInit = needsOverrides
    ? `new BlockItem(${constName}, ${itemProps.anonymous}) {\n${overrides(spec, gameVersion, 2, itemProps.needsEnchantmentOverride)}\n\t}`
    : `new BlockItem(${constName}, ${itemProps.simple})`;
  const oldTooltip = !versionAtLeast(gameVersion, 1, 21, 5);

  return [
    `package ${basePackage}.elements;`,
    "",
    `import ${id.packageName}.${id.className};`,
    "import net.minecraft.core.registries.Registries;",
    "import net.minecraft.world.item.BlockItem;",
    "import net.minecraft.world.item.Item;",
    ...(spec.rarity && spec.rarity !== "common" ? ["import net.minecraft.world.item.Rarity;"] : []),
    ...(needsItemStack ? ["import net.minecraft.network.chat.Component;"] : []),
    ...(needsItemStack ? ["import net.minecraft.world.item.ItemStack;"] : []),
    ...(needsOverrides ? ["import net.minecraft.world.item.TooltipFlag;"] : []),
    ...(vanillaTab ? ["import net.minecraft.world.item.CreativeModeTabs;"] : []),
    ...(vanillaTab ? ["import net.neoforged.neoforge.event.BuildCreativeModeTabContentsEvent;"] : []),
    ...(spec.tooltip && oldTooltip ? ["import net.minecraft.world.level.Level;"] : []),
    ...(spec.tooltip && oldTooltip ? ["import java.util.List;"] : []),
    ...(spec.tooltip && !oldTooltip
      ? ["import net.minecraft.world.item.component.TooltipDisplay;", "import java.util.function.Consumer;"]
      : []),
    "import net.minecraft.world.level.block.Block;",
    "import net.minecraft.world.level.block.SoundType;",
    "import net.minecraft.world.level.block.state.BlockBehaviour;",
    ...(needsOverrides ? ["import net.minecraft.world.level.block.state.BlockState;"] : []),
    "import net.neoforged.bus.api.SubscribeEvent;",
    "import net.neoforged.fml.common.EventBusSubscriber;",
    "import net.neoforged.neoforge.registries.RegisterEvent;",
    "",
    `/** Элемент «${javaString(name)}»: блок и его предметная форма. */`,
    `@EventBusSubscriber(modid = "${modId}")`,
    `public class ${className} {`,
    `\tprivate ${className}() {}`,
    "",
    `\tpublic static final Block ${constName} = new Block(${blockProps});`,
    "",
    `\tpublic static final Item ${constName}_ITEM = ${itemInit};`,
    "",
    "\t// Регистрация в реестрах событием RegisterEvent: блок и предмет",
    "\t// появляются в игре без правки главного класса мода.",
    "\t@SubscribeEvent",
    "\tpublic static void onRegister(RegisterEvent event) {",
    "\t\tevent.register(Registries.BLOCK,",
    `\t\t\thelper -> helper.register(${idExpr}, ${constName}));`,
    "\t\tevent.register(Registries.ITEM,",
    `\t\t\thelper -> helper.register(${idExpr}, ${constName}_ITEM));`,
    "\t}",
    ...(vanillaTab ? neoforgeVanillaTabLines(vanillaTab, `${constName}_ITEM`) : []),
    "}",
    "",
  ].join("\n");
}

/** Java-класс самостоятельного предмета для NeoForge. */
function neoforgeItemJava(
  basePackage: string,
  modId: string,
  gameVersion: string,
  className: string,
  constName: string,
  name: string,
  spec: ElementSpec,
): string {
  const id = identifierRefFor(gameVersion);
  const idExpr = elementIdExpr(gameVersion, modId, name);
  const props = itemPropertiesChain(spec, gameVersion);
  const needsOverrides =
    spec.glow === true ||
    (spec.destroySpeed ?? 1) !== 1 ||
    Boolean(spec.tooltip) ||
    props.needsEnchantmentOverride;
  const vanillaTab = vanillaTabId(spec);
  const needsItemStack = needsOverrides || vanillaTab !== null;
  const oldTooltip = !versionAtLeast(gameVersion, 1, 21, 5);
  const itemInit = needsOverrides
    ? `new Item(${props.anonymous}) {\n${overrides(spec, gameVersion, 2, props.needsEnchantmentOverride)}\n\t}`
    : `new Item(${props.simple})`;

  return [
    `package ${basePackage}.elements;`,
    "",
    `import ${id.packageName}.${id.className};`,
    "import net.minecraft.core.registries.Registries;",
    "import net.minecraft.world.item.Item;",
    ...(spec.rarity && spec.rarity !== "common" ? ["import net.minecraft.world.item.Rarity;"] : []),
    ...(needsItemStack ? ["import net.minecraft.network.chat.Component;"] : []),
    ...(needsItemStack ? ["import net.minecraft.world.item.ItemStack;"] : []),
    ...(needsOverrides ? ["import net.minecraft.world.item.TooltipFlag;"] : []),
    ...(vanillaTab ? ["import net.minecraft.world.item.CreativeModeTabs;"] : []),
    ...(vanillaTab ? ["import net.neoforged.neoforge.event.BuildCreativeModeTabContentsEvent;"] : []),
    ...(spec.tooltip && oldTooltip ? ["import net.minecraft.world.level.Level;"] : []),
    ...(needsOverrides ? ["import net.minecraft.world.level.block.state.BlockState;"] : []),
    ...(spec.tooltip && oldTooltip ? ["import java.util.List;"] : []),
    ...(spec.tooltip && !oldTooltip
      ? ["import net.minecraft.world.item.component.TooltipDisplay;", "import java.util.function.Consumer;"]
      : []),
    "import net.neoforged.bus.api.SubscribeEvent;",
    "import net.neoforged.fml.common.EventBusSubscriber;",
    "import net.neoforged.neoforge.registries.RegisterEvent;",
    "",
    `/** Элемент «${javaString(name)}»: предмет. */`,
    `@EventBusSubscriber(modid = "${modId}")`,
    `public class ${className} {`,
    `\tprivate ${className}() {}`,
    "",
    `\tpublic static final Item ${constName} = ${itemInit};`,
    "",
    "\t// Регистрация в реестре событием RegisterEvent: предмет появляется",
    "\t// в игре без правки главного класса мода.",
    "\t@SubscribeEvent",
    "\tpublic static void onRegister(RegisterEvent event) {",
    "\t\tevent.register(Registries.ITEM,",
    `\t\t\thelper -> helper.register(${idExpr}, ${constName}));`,
    "\t}",
    ...(vanillaTab ? neoforgeVanillaTabLines(vanillaTab, constName) : []),
    "}",
    "",
  ].join("\n");
}

/**
 * Добавление предмета в существующую ванильную вкладку (NeoForge).
 *
 * Ванильные вкладки создаёт сам Minecraft, поэтому свою регистрировать
 * нельзя — можно только дописать предмет событием
 * BuildCreativeModeTabContentsEvent: после загрузки реестров событие
 * раздаётся подписчикам (IModBusEvent — mod-шина), а сравнение ключа
 * вкладки выбирает нужную. Возвращаем строки метода-подписчика для
 * класса элемента.
 */
function neoforgeVanillaTabLines(vanillaTab: string, iconItem: string): string[] {
  const constName = VANILLA_TABS[vanillaTab.toLowerCase()];
  if (!constName) {
    return [];
  }
  return [
    "",
    "\t/** Добавление в ванильную вкладку творчества. */",
    "\t@SubscribeEvent",
    "\tpublic static void addToVanillaTab(BuildCreativeModeTabContentsEvent event) {",
    `\t\tif (event.getTabKey() == CreativeModeTabs.${constName}) {`,
    `\t\t\tevent.accept(new ItemStack(${iconItem}));`,
    "\t\t}",
    "\t}",
  ];
}

/**
 * Цепочка BlockBehaviour.Properties для блока.
 * Все вызовы — ванильные и существуют с 1.20.1.
 */
function blockPropertiesChain(spec: ElementSpec): string {
  const parts = ["BlockBehaviour.Properties.of()"];
  if (spec.hardness !== undefined) {
    parts.push(`.destroyTime(${floatLiteral(spec.hardness)})`);
  }
  if (spec.resistance !== undefined) {
    parts.push(`.explosionResistance(${floatLiteral(spec.resistance)})`);
  }
  if (spec.lightLevel !== undefined && spec.lightLevel > 0) {
    parts.push(`.lightLevel(state -> ${clamp(Math.round(spec.lightLevel), 0, 15)})`);
  }
  if (spec.sound) {
    parts.push(`.sound(SoundType.${soundConstant(spec.sound)})`);
  }
  if (spec.requiresCorrectTool === true) {
    parts.push(".requiresCorrectToolForDrops()");
  }
  return parts.join("\n\t\t\t");
}

/**
 * Цепочка Item.Properties.
 *
 * Зачаровываемость: с 1.21.2 это свойство enchantable; в старых версиях
 * метода нет, и без переопределения getEnchantmentValue не обойтись —
 * оно попадает в анонимный подкласс отдельно.
 */
function itemPropertiesChain(
  spec: ElementSpec,
  gameVersion: string,
): { simple: string; anonymous: string; needsEnchantmentOverride: boolean } {
  const parts = ["new Item.Properties()"];
  const needsEnchantmentOverride =
    (spec.enchantability ?? 0) > 0 && !versionAtLeast(gameVersion, 1, 21, 2);
  if (spec.maxStackSize !== undefined) {
    parts.push(`.stacksTo(${clamp(Math.round(spec.maxStackSize), 1, 64)})`);
  }
  if (spec.rarity && spec.rarity !== "common") {
    parts.push(`.rarity(Rarity.${spec.rarity.toUpperCase()})`);
  }
  if (spec.fireResistant === true) {
    parts.push(".fireResistant()");
  }
  if ((spec.enchantability ?? 0) > 0 && !needsEnchantmentOverride) {
    parts.push(`.enchantable(${clamp(Math.round(spec.enchantability!), 0, 255)})`);
  }
  return { simple: parts.join(""), anonymous: parts.join("\n\t\t\t"), needsEnchantmentOverride };
}

/**
 * Переопределения анонимного подкласса Item.
 *
 * Начиная с 1.21.5 appendHoverText принимает TooltipDisplay и Consumer
 * вместо (Level, List<Component>) — подпись выбирается по версии игры.
 * Зачаровываемость до 1.21.2 тоже переопределение (getEnchantmentValue).
 */
function overrides(
  spec: ElementSpec,
  gameVersion: string,
  indent: number,
  withEnchantment = false,
): string {
  const pad = "\t".repeat(indent);
  const oldTooltip = !versionAtLeast(gameVersion, 1, 21, 5);
  const lines: string[] = [];
  if (spec.glow === true) {
    lines.push(`${pad}@Override`);
    lines.push(`${pad}public boolean isFoil(ItemStack stack) {`);
    lines.push(`${pad}\treturn true;`);
    lines.push(`${pad}}`);
    lines.push("");
  }
  if (withEnchantment && (spec.enchantability ?? 0) > 0) {
    lines.push(`${pad}@Override`);
    lines.push(`${pad}public int getEnchantmentValue() {`);
    lines.push(`${pad}\treturn ${clamp(Math.round(spec.enchantability!), 0, 255)};`);
    lines.push(`${pad}}`);
    lines.push("");
  }
  if ((spec.destroySpeed ?? 1) !== 1) {
    lines.push(`${pad}@Override`);
    lines.push(`${pad}public float getDestroySpeed(ItemStack stack, BlockState state) {`);
    lines.push(`${pad}\treturn ${floatLiteral(spec.destroySpeed!)};`);
    lines.push(`${pad}}`);
    lines.push("");
  }
  if (spec.tooltip) {
    lines.push(`${pad}@Override`);
    if (oldTooltip) {
      lines.push(
        `${pad}public void appendHoverText(ItemStack stack, Level level, List<Component> tooltip, TooltipFlag flag) {`,
      );
      lines.push(`${pad}\ttooltip.add(Component.literal("${javaString(spec.tooltip)}"));`);
    } else {
      lines.push(
        `${pad}public void appendHoverText(ItemStack stack, Item.TooltipContext context, TooltipDisplay display, Consumer<Component> tooltip, TooltipFlag flag) {`,
      );
      lines.push(`${pad}\ttooltip.accept(Component.literal("${javaString(spec.tooltip)}"));`);
    }
    lines.push(`${pad}}`);
    lines.push("");
  }
  return lines.join("\n").replace(/\n$/, "");
}

/**
 * Код вкладки творчества для элемента.
 *
 * Разложен на две части, потому что в Java они живут в разных местах:
 * `fields` — статические поля уровня класса, `init` — тело
 * onInitialize.
 *
 * Свои вкладки в класс элемента не входят вообще: они живут в общем
 * классе ModTabs (см. writeModTabs), потому что вкладка одна на
 * название, а не один на элемент — иначе два блока с названием
 * «Мои блоки» создали бы две одинаковые вкладки, и реестр бы упал
 * на второй регистрации. Здесь остаётся только вызов, гарантирующий,
 * что ModTabs инициализируется при загрузке мода.
 *
 * Способы взаимоисключающие: сначала своя вкладка (creativeTabName,
 * затем для обратной совместимости старый флаг creativeTab), и только
 * если её нет — добавление в существующую ванильную вкладку.
 */
function tabCode(
  name: string,
  spec: ElementSpec,
  iconItem: string,
): { fields: string[]; init: string[] } {
  const guiName = spec.displayName?.trim() || pascalCase(name);
  const tabName = ownTabTitle(spec, guiName);
  if (tabName) {
    return {
      fields: [],
      init: [
        "\t\t// Статические поля ModTabs регистрируют общие вкладки",
        "\t\t// мода при первом обращении к классу.",
        "\t\tModTabs.register();",
      ],
    };
  }
  if (spec.vanillaTab) {
    return { fields: [], init: vanillaTabLines(spec.vanillaTab, iconItem) };
  }
  return { fields: [], init: [] };
}

/**
 * Название своей вкладки элемента, либо null, если вкладки нет.
 *
 * Старый флаг creativeTab трактуется как «вкладка с названием из GUI» —
 * так он и работал раньше, поведение сохранено.
 */
function ownTabTitle(spec: ElementSpec, guiName: string): string | null {
  const explicit = spec.creativeTabName?.trim();
  if (explicit) return explicit;
  if (spec.creativeTab === true) return guiName;
  return null;
}

/** Запись библиотеки элементов — ровно то, что лежит в .mcide/elements.json. */
type LibraryRecord = { name: string; kind: ElementKind; spec: ElementSpec };

/**
 * Библиотека проекта — источник истины о своих вкладках.
 *
 * Файл мог отсутствовать (проект без элементов) или быть битым: тогда
 * возвращаем пусто, генерация при этом не падает.
 */
async function readLibraryRecords(projectDir: string): Promise<LibraryRecord[]> {
  try {
    const raw = await readFile(join(projectDir, ".mcide", "elements.json"), "utf8");
    const parsed = JSON.parse(raw) as { elements?: unknown };
    if (!Array.isArray(parsed.elements)) return [];
    return parsed.elements.filter(
      (entry): entry is LibraryRecord =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as LibraryRecord).name === "string" &&
        ((entry as LibraryRecord).kind === "block" || (entry as LibraryRecord).kind === "item") &&
        typeof (entry as LibraryRecord).spec === "object",
    );
  } catch {
    return [];
  }
}

/**
 * Группировка элементов по названию своей вкладки.
 *
 * Общая для Fabric и NeoForge: во вкладку попадают все записи с одним
 * названием, включая текущий элемент — его запись в библиотеку ещё не
 * попала, поэтому подменяем её сами. Пропускаем записи, чьи классы
 * удалены руками: ссылка на несуществующий класс сломала бы компиляцию
 * всего мода.
 */
async function collectTabGroups(
  ctx: { projectDir: string; basePackage: string },
  current: LibraryRecord,
): Promise<Map<string, string[]>> {
  const { projectDir, basePackage } = ctx;
  const javaDir = join(projectDir, "src", "main", "java", ...basePackage.split("."), "elements");
  const records = await readLibraryRecords(projectDir);
  const merged = [...records.filter((record) => record.name !== current.name), current];

  // Порядок групп и полей внутри них фиксируем сортировкой — иначе
  // пересборка меняла бы порядок кода без всякой причины.
  const groups = new Map<string, string[]>();
  for (const record of [...merged].sort((a, b) => a.name.localeCompare(b.name))) {
    const guiName = record.spec.displayName?.trim() || pascalCase(record.name);
    const title = ownTabTitle(record.spec, guiName);
    if (!title) continue;
    const className = elementClassName(record.name);
    const constName = constantCase(record.name);
    // Записи и файлы расходятся, если файлы удаляли руками.
    if (record.name !== current.name && !(await exists(join(javaDir, `${className}.java`)))) {
      continue;
    }
    const ref = record.kind === "block" ? `${className}.${constName}_ITEM` : `${className}.${constName}`;
    const members = groups.get(title) ?? [];
    if (!members.includes(ref)) members.push(ref);
    groups.set(title, members);
  }
  return groups;
}

/**
 * Пересборка общего класса своих вкладок ModTabs (Fabric).
 *
 * Вкладка — одна на название, а не один на элемент: два блока с названием
 * «Мои блоки» должны попасть в одну вкладку, иначе реестр упал бы на
 * второй регистрации с тем же id. Поэтому класс вкладок пересобирается
 * целиком из библиотеки при каждом создании или редактировании элемента.
 *
 * Возвращает путь к файлу или null, если вкладок нет и файла не было —
 * тогда лишний класс в проекте не появляется.
 */
async function writeModTabs(
  ctx: { projectDir: string; basePackage: string; modId: string; gameVersion: string },
  current: LibraryRecord,
): Promise<string | null> {
  const { projectDir, basePackage, modId, gameVersion } = ctx;
  const javaDir = join(projectDir, "src", "main", "java", ...basePackage.split("."), "elements");
  const modTabsPath = join(javaDir, "ModTabs.java");

  const groups = await collectTabGroups(ctx, current);

  if (groups.size === 0 && !(await exists(modTabsPath))) {
    // Даже пустых вкладок не должно хватить, чтобы потерять файл: классы
    // элементов со своей вкладкой вызывают ModTabs.register(), и без
    // файла они перестанут компилироваться. Проверяем вызовы в классах.
    const callsRegister = await anyElementCallsModTabs(javaDir);
    if (!callsRegister) return null;
  }

  await mkdir(dirname(modTabsPath), { recursive: true });
  await writeFile(modTabsPath, modTabsJava(basePackage, modId, gameVersion, groups));
  return modTabsPath;
}

/**
 * Пересборка общего класса своих вкладок ModTabs (NeoForge).
 *
 * Та же схема «одна вкладка на название», но регистрация идёт событиями:
 * класс помечен @EventBusSubscriber, поэтому элементы к нему не
 * обращаются, и защита от потери файла по вызовам register() не нужна.
 * Зато при пустом наборе вкладок старый файл всё равно перезаписывается
 * пустым: в нём могли остаться ссылки на удалённые руками классы.
 */
async function writeNeoForgeModTabs(
  ctx: { projectDir: string; basePackage: string; modId: string; gameVersion: string },
  current: LibraryRecord,
): Promise<string | null> {
  const { projectDir, basePackage, modId, gameVersion } = ctx;
  const javaDir = join(projectDir, "src", "main", "java", ...basePackage.split("."), "elements");
  const modTabsPath = join(javaDir, "ModTabs.java");

  const groups = await collectTabGroups(ctx, current);

  if (groups.size === 0) {
    if (!(await exists(modTabsPath))) return null;
  }

  await mkdir(dirname(modTabsPath), { recursive: true });
  await writeFile(modTabsPath, neoforgeModTabsJava(basePackage, modId, gameVersion, groups));
  return modTabsPath;
}

/**
 * Есть ли среди классов элементов вызов ModTabs.register().
 *
 * Нужно, чтобы не удалить файл, на который классы элементов ссылаются:
 * записи из библиотеки могли уйти, а классы — пережить их.
 */
async function anyElementCallsModTabs(javaDir: string): Promise<boolean> {
  let names: string[];
  try {
    names = await readdir(javaDir);
  } catch {
    return false;
  }
  for (const name of names) {
    if (!name.endsWith(".java") || name === "ModTabs.java") continue;
    try {
      const source = await readFile(join(javaDir, name), "utf8");
      if (source.includes("ModTabs.register()")) return true;
    } catch {
      // Файл пропал между чтением списка и чтением содержимого — не страшно.
    }
  }
  return false;
}

/**
 * Java-класс ModTabs: статические поля своих вкладок + метод register().
 *
 * Метод пустой: обращение к нему инициализирует класс, а статические
 * поля выше при инициализации регистрируют вкладки в реестре. Так
 * элементу со своей вкладкой достаточно одной строки в onInitialize,
 * а сам класс элемента не знает о вкладке ничего.
 */
function modTabsJava(
  basePackage: string,
  modId: string,
  gameVersion: string,
  groups: Map<string, string[]>,
): string {
  const id = identifierRefFor(gameVersion);
  const titles = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  const usedIds = new Set<string>();
  const fields: string[] = [];

  for (const title of titles) {
    // Идентификатор в реестре — только латиница: транслитерация, а при
    // пустом результате — детерминированный хэш. Дубли названий с одним
    // идентификатором разводим по первым буквам хэша.
    let slug = tabIdentifier(title);
    if (usedIds.has(slug)) {
      slug = `${slug}_${createHash("sha1").update(title).digest("hex").slice(0, 4)}`;
    }
    usedIds.add(slug);
    const field = `TAB_${slug.toUpperCase()}`;
    const idExpr = versionAtLeast(gameVersion, 1, 21)
      ? `${id.className}.fromNamespaceAndPath("${modId}", "${slug}")`
      : `new ${id.className}("${modId}", "${slug}")`;
    const members = groups.get(title) ?? [];

    fields.push(
      `\t/** Вкладка «${javaString(title)}»: общая для всех её элементов. */`,
      `\tpublic static final CreativeModeTab ${field} = Registry.register(`,
      "\t\tBuiltInRegistries.CREATIVE_MODE_TAB,",
      `\t\t${idExpr},`,
      "\t\tCreativeModeTab.builder(CreativeModeTab.Row.BOTTOM, 0)",
      `\t\t\t.title(Component.literal("${javaString(title)}"))`,
      `\t\t\t.icon(() -> new ItemStack(${members[0]}))`,
      "\t\t\t.displayItems((parameters, output) -> {",
      ...members.map((ref) => `\t\t\t\toutput.accept(${ref});`),
      "\t\t\t})",
      "\t\t\t.build());",
      "",
    );
  }

  const hasTabs = fields.length > 0;
  return [
    `package ${basePackage}.elements;`,
    "",
    ...(hasTabs
      ? [
          "import net.minecraft.core.Registry;",
          "import net.minecraft.core.registries.BuiltInRegistries;",
          "import net.minecraft.network.chat.Component;",
          `import ${id.packageName}.${id.className};`,
          "import net.minecraft.world.item.CreativeModeTab;",
          "import net.minecraft.world.item.ItemStack;",
          "",
        ]
      : []),
    "/**",
    " * Свои вкладки творчества этого мода.",
    " *",
    " * Файл целиком принадлежит IDE и пересобирается из библиотеки",
    " * элементов: вкладка одна на название независимо от числа участников,",
    " * каждый элемент лишь вызывает register() из onInitialize.",
    " */",
    "public final class ModTabs {",
    "\tprivate ModTabs() {}",
    "",
    ...(fields.length > 0 ? [...fields] : ["\t// Своих вкладок в проекте пока нет.", ""]),
    "\tpublic static void register() {",
    "\t\t// Пусто по замыслу: обращение к классу выполняет статическую",
    "\t\t// инициализацию, а она регистрирует вкладки выше.",
    "\t}",
    "}",
    "",
  ].join("\n");
}

/**
 * Java-класс ModTabs для NeoForge: статические поля своих вкладок +
 * подписка на RegisterEvent.
 *
 * В отличие от Fabric-версии (метод register(), который элементам нужно
 * вызывать из onInitialize), у NeoForge класс подписан на RegisterEvent
 * сам через @EventBusSubscriber: вкладки регистрируются в реестре
 * событием, а у элементов к ModTabs нет ни одной ссылки.
 */
function neoforgeModTabsJava(
  basePackage: string,
  modId: string,
  gameVersion: string,
  groups: Map<string, string[]>,
): string {
  const id = identifierRefFor(gameVersion);
  const titles = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  const usedIds = new Set<string>();
  const fields: string[] = [];
  const registrations: string[] = [];

  for (const title of titles) {
    // Идентификатор в реестре — только латиница: транслитерация, а при
    // пустом результате — детерминированный хэш. Дубли названий с одним
    // идентификатором разводим по первым буквам хэша.
    let slug = tabIdentifier(title);
    if (usedIds.has(slug)) {
      slug = `${slug}_${createHash("sha1").update(title).digest("hex").slice(0, 4)}`;
    }
    usedIds.add(slug);
    const field = `TAB_${slug.toUpperCase()}`;
    const idExpr = versionAtLeast(gameVersion, 1, 21)
      ? `${id.className}.fromNamespaceAndPath("${modId}", "${slug}")`
      : `new ${id.className}("${modId}", "${slug}")`;
    const members = groups.get(title) ?? [];

    fields.push(
      `\t/** Вкладка «${javaString(title)}»: общая для всех её элементов. */`,
      `\tpublic static final CreativeModeTab ${field} = CreativeModeTab.builder()`,
      `\t\t.title(Component.literal("${javaString(title)}"))`,
      `\t\t.icon(() -> new ItemStack(${members[0]}))`,
      "\t\t.displayItems((parameters, output) -> {",
      ...members.map((ref) => `\t\t\toutput.accept(${ref});`),
      "\t\t})",
      "\t\t.build();",
      "",
    );
    registrations.push(`\t\t\thelper.register(${idExpr}, ${field});`);
  }

  const hasTabs = fields.length > 0;
  return [
    `package ${basePackage}.elements;`,
    "",
    ...(hasTabs
      ? [
          `import ${id.packageName}.${id.className};`,
          "import net.minecraft.core.registries.Registries;",
          "import net.minecraft.network.chat.Component;",
          "import net.minecraft.world.item.CreativeModeTab;",
          "import net.minecraft.world.item.ItemStack;",
          "",
        ]
      : []),
    "import net.neoforged.bus.api.SubscribeEvent;",
    "import net.neoforged.fml.common.EventBusSubscriber;",
    "import net.neoforged.neoforge.registries.RegisterEvent;",
    "",
    "/**",
    " * Свои вкладки творчества этого мода.",
    " *",
    " * Файл целиком принадлежит IDE и пересобирается из библиотеки",
    " * элементов: вкладка одна на название независимо от числа участников.",
    " * Класс подписан на RegisterEvent автоматически — править главный",
    " * класс мода не нужно.",
    " */",
    `@EventBusSubscriber(modid = "${modId}")`,
    "public final class ModTabs {",
    "\tprivate ModTabs() {}",
    "",
    ...(hasTabs ? fields : ["\t// Своих вкладок в проекте пока нет.", ""]),
    ...(hasTabs
      ? [
          "\t@SubscribeEvent",
          "\tpublic static void onRegister(RegisterEvent event) {",
          "\t\tevent.register(Registries.CREATIVE_MODE_TAB, helper -> {",
          ...registrations,
          "\t\t});",
          "\t}",
        ]
      : []),
    "}",
    "",
  ].join("\n");
}

/**
 * Добавление предмета в существующую ванильную вкладку.
 *
 * Ванильные вкладки создаются самим Minecraft, поэтому свою
 * регистрировать нельзя — можно только дописать в них свой предмет
 * через событие Fabric API. Для этого нужен точный id вкладки
 * (CreativeModeTabs.BUILDING_BLOCKS и т.п.).
 *
 * Возвращаем код, который регистрирует listener на событие
 * ItemGroupEvents.modifyEntriesEvent и добавляет предмет в конец.
 */
function vanillaTabLines(vanillaTab: string, iconItem: string): string[] {
  const constName = VANILLA_TABS[vanillaTab.toLowerCase()];
  if (!constName) {
    return [];
  }
  return [
    "\t\t// Добавляем предмет в ванильную вкладку.",
    "\t\tItemGroupEvents.modifyEntriesEvent(CreativeModeTabs." + constName + ")",
    `\t\t\t.register((entries) -> entries.accept(${iconItem}));`,
  ];
}

/** Соответствие id ванильных вкладок константам CreativeModeTabs. */
const VANILLA_TABS: Record<string, string> = {
  building_blocks: "BUILDING_BLOCKS",
  colored_blocks: "COLORED_BLOCKS",
  natural_blocks: "NATURAL_BLOCKS",
  functional_blocks: "FUNCTIONAL_BLOCKS",
  redstone_blocks: "REDSTONE_BLOCKS",
  hotbar: "HOTBAR",
  search: "SEARCH",
  tools_and_utilities: "TOOLS_AND_UTILITIES",
  combat: "COMBAT",
  food_and_drinks: "FOOD_AND_DRINKS",
  ingredients: "INGREDIENTS",
  spawn_eggs: "SPAWN_EGGS",
  op_blocks: "OP_BLOCKS",
  inventory: "INVENTORY",
};

function floatLiteral(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return `${rounded}F`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function soundConstant(sound: string): string {
  const known: Record<string, string> = {
    wood: "WOOD", stone: "STONE", dirt: "DIRT", metal: "METAL",
    grass: "GRASS", glass: "GLASS", sand: "SAND", gravel: "GRAVEL",
  };
  return known[sound.toLowerCase()] ?? "STONE";
}

/** Стандартная таблица выпадения: блок падает сам. */
function lootTable(modId: string, name: string): string {
  return `${JSON.stringify(
    {
      type: "minecraft:block",
      pools: [
        {
          rolls: 1,
          bonus_rolls: 0,
          entries: [{ type: "minecraft:item", name: `${modId}:${name}` }],
          conditions: [{ condition: "minecraft:survives_explosion" }],
        },
      ],
      random_sequence: `${modId}:blocks/${name}`,
    },
    null,
    2,
  )}\n`;
}

/** Дописывает пары ключ-значение в JSON-файл, создавая его при необходимости. */
async function mergeJson(path: string, edits: Record<string, string>): Promise<void> {
  let value: Record<string, unknown> = {};
  try {
    value = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  } catch {
    // Файла нет или он не читается — начинаем с пустого словаря.
  }
  Object.assign(value, edits);
  // Каталог может отсутствовать: в чистом проекте нет assets/<modid>/lang,
  // если его не создал ни генератор проекта, ни пользователь.
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

/** Добавляет класс в список main-точек входа fabric.mod.json. */
async function mergeEntrypoint(path: string, entry: string): Promise<void> {
  const raw = JSON.parse(await readFile(path, "utf8")) as {
    entrypoints?: { main?: string[] };
  };
  const main = raw.entrypoints?.main ?? [];
  if (!main.includes(entry)) {
    main.push(entry);
  }
  raw.entrypoints = { ...(raw.entrypoints ?? {}), main };
  await writeFile(path, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function rel(root: string, path: string): string {
  return path.slice(root.length + 1).replaceAll("\\", "/");
}

/**
 * Дописывает id в values тега, не трогая чужие записи: файлы mineable
 * общие для всего мода, и второй блок с тем же инструментом обязан
 * расширить список, а не заменить его.
 */
async function mergeTagValues(path: string, id: string): Promise<void> {
  let values: string[] = [];
  try {
    values = (JSON.parse(await readFile(path, "utf8")) as { values?: string[] }).values ?? [];
  } catch {
    // Файла нет — начнём с пустого списка.
  }
  if (!values.includes(id)) {
    values.push(id);
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ replace: false, values }, null, 2)}\n`, "utf8");
}

/**
 * Убирает id из значений тега, не трогая чужие записи. Файл не создаёт:
 * если тега нет — удалять нечего.
 */
async function removeTagValue(path: string, id: string): Promise<void> {
  let values: string[];
  try {
    values = (JSON.parse(await readFile(path, "utf8")) as { values?: string[] }).values ?? [];
  } catch {
    return;
  }
  if (!values.includes(id)) {
    return;
  }
  await writeFile(
    path,
    `${JSON.stringify({ replace: false, values: values.filter((value) => value !== id) }, null, 2)}\n`,
    "utf8",
  );
}

/**
 * Текстура-заглушка 16×16: шахматный узор двух оттенков, окрашенных
 * детерминированно от имени элемента. Минимальный PNG-энкодер: IHDR,
 * IDAT (zlib), IEND — без зависимостей.
 */
export function placeholderPng(name: string): Buffer {
  const size = 16;
  const stride = size * 4 + 1; // байт фильтра на строку
  const raw = Buffer.alloc(size * stride);
  let seed = 2166136261;
  for (const ch of name) {
    seed = (seed ^ ch.charCodeAt(0)) >>> 0;
    seed = (seed * 16777619) >>> 0;
  }
  const next = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return (seed >>> 16) & 0xff;
  };
  let offset = 0;
  for (let y = 0; y < size; y++) {
    raw[offset++] = 0;
    for (let x = 0; x < size; x++) {
      const checker = (Math.floor(x / 4) + Math.floor(y / 4)) % 2;
      const base = checker === 0 ? 130 : 185;
      raw[offset++] = Math.min(255, base + (next() % 40));
      raw[offset++] = Math.min(255, base + (next() % 40));
      raw[offset++] = Math.min(255, base + (next() % 40));
      raw[offset++] = 255;
    }
  }
  return png(size, size, raw);
}

function png(width: number, height: number, raw: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // глубина
  ihdr[9] = 6; // RGBA
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head, body, crc]);
}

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

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
