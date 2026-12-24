/**
 * Базовые типы IDE: лоадеры, версии, манифест проекта.
 */

/**
 * Ядра серверов, под которые IDE умеет создавать плагины.
 *
 * Плагин пишется один и тот же (Bukkit API), но компилируется против
 * api конкретного ядра: у каждого свой артефакт в maven и свой
 * репозиторий. Список — источник истины: от него тип LoaderId и
 * таблица PLUGIN_CORES (compiler следит, чтобы они не разъезжались).
 */
export const PLUGIN_LOADERS = ["paper", "spigot", "purpur", "folia"] as const;

export type PluginLoaderId = (typeof PLUGIN_LOADERS)[number];

/**
 * Тип проекта, который умеет создавать IDE.
 *
 * Слово «лоадер» для датапака и плагина неточное — это просто
 * обозначение того, чем является проект. Поле loader живёт в манифесте
 * и во всех местах, где нужно отличить мод от плагина от датапака.
 */
export type LoaderId = "fabric" | "neoforge" | "datapack" | "sandbox" | PluginLoaderId;

/** Все поддерживаемые типы проектов — белый список для чтения манифеста. */
export const LOADER_IDS: readonly LoaderId[] = [
  "fabric",
  "neoforge",
  "datapack",
  "sandbox",
  ...PLUGIN_LOADERS,
];

/** Плагин ли это (в отличие от мода и датапака). */
export function isPluginLoader(loader: LoaderId | undefined | null): loader is PluginLoaderId {
  return loader != null && (PLUGIN_LOADERS as readonly string[]).includes(loader);
}

export interface GameVersion {
  /** Например "1.21.11" или "26.1" */
  version: string;
  stable: boolean;
}

/** Полный набор версий, нужных чтобы создать проект. */
export interface FabricToolchain {
  loader: "fabric";
  gameVersion: string;
  loaderVersion: string;
  loomVersion: string;
  /** null, если Fabric API под эту версию игры не выпущен */
  fabricApiVersion: string | null;
  /** Версия Java, под которую компилируется мод */
  javaVersion: number;
  /** Минимальная JVM для запуска Gradle. Обычно выше javaVersion. */
  gradleRuntimeJava: number;
}

export interface NeoForgeToolchain {
  loader: "neoforge";
  gameVersion: string;
  neoForgeVersion: string;
  moddevGradleVersion: string;
  javaVersion: number;
  gradleRuntimeJava: number;
}

/**
 * Датапак не компилируется: это папка с JSON и mcfunction.
 * Java и Gradle здесь намеренно отсутствуют — показывать их
 * в строке состояния было бы враньём.
 */
export interface DatapackToolchain {
  loader: "datapack";
  gameVersion: string;
  /** Основная часть формата пакета (pack_format), например 94 */
  packFormat: number;
  /** Минорная часть формата, 0 если версия формата целая */
  packFormatMinor: number;
}

/**
 * Серверный плагин: Java и Gradle есть, Minecraft-загрузчика нет.
 *
 * loader — конкретное ядро (paper, spigot, purpur, folia); артефакт
 * api и его репозиторий берутся из PLUGIN_CORES по нему, а не
 * дублируются здесь: поле версии общее для всех четырёх ядер.
 */
export interface PluginToolchain {
  loader: PluginLoaderId;
  gameVersion: string;
  /** Версия api-артефакта в maven, например 1.21.11-R0.1-SNAPSHOT */
  pluginApiVersion: string;
  javaVersion: number;
  gradleRuntimeJava: number;
}

/**
 * Песочница: обычный Java-проект без Minecraft.
 *
 * Нужна, чтобы учить Java в той же IDE: есть компиляция, запуск и
 * подсказки, но нет ни загрузчика, ни игры, поэтому версии Minecraft
 * здесь нет вовсе. Сборка идёт тем же Gradle, что и у остальных
 * проектов, — так подсказки редактора получают classpath JDK без
 * отдельной ветки импорта.
 */
export interface SandboxToolchain {
  loader: "sandbox";
  /** Версия Java, под которую компилируется и запускается код. */
  javaVersion: number;
  /** Минимальная JVM для запуска Gradle. */
  gradleRuntimeJava: number;
}

export type Toolchain =
  | FabricToolchain
  | NeoForgeToolchain
  | DatapackToolchain
  | SandboxToolchain
  | PluginToolchain;

/** Метаданные версии, доступной в мастере создания проекта. */
export interface LoaderVersionOption {
  toolchain: Toolchain;
  /** Человекочитаемая метка, например "Fabric 1.21.11" */
  label: string;
}

/**
 * Манифест проекта (`project.json` в корне). Хранит всё, что IDE знает о
 * проекте сверх того, что лежит в его файлах.
 */
export interface ProjectManifest {
  /** Версия формата манифеста, для будущей миграции */
  schemaVersion: 1;
  name: string;
  modId: string;
  loader: LoaderId;
  /**
   * Версия Minecraft. Пусто у песочницы: это Java-проект без игры,
   * и выдумывать для него версию значило бы врать в интерфейсе.
   */
  gameVersion?: string;
  /** Базовый пакет Java, например "com.example.mymod" */
  basePackage: string;
  /** Зафиксированные на момент создания версии. Позволяет открыть проект
   *  без сети и без обращения к мета-эндпоинтам. */
  toolchain: Toolchain;
  /** Имя Gradle-проекта */
  gradleProjectName: string;
  createdAt: string;
  /** ID генератора, которым создан проект. Формат "<loader>@<версия>" */
  generatedBy: string;
}

/** Параметры мастера создания проекта. */
export interface NewProjectRequest {
  /** Куда положить проект */
  parentDir: string;
  /** Имя папки проекта */
  dirName: string;
  name: string;
  modId: string;
  basePackage: string;
  toolchain: Toolchain;
}

export interface CreateProjectResult {
  path: string;
  manifest: ProjectManifest;
}

/**
 * Свойства блока или предмета в диалоге создания — как в MCreator.
 *
 * Всё, что здесь перечислено, выражается ванильным API: цепочками
 * Item.Properties / BlockBehaviour.Properties и переопределениями
 * методов подкласса. Классов Fabric API в сгенерированном коде нет —
 * см. модуль elements.
 */
export interface ElementSpec {
  /** Название в GUI — попадает в lang вместо автогенерированного. */
  displayName?: string;
  /** Редкость: цвет имени предмета. */
  rarity?: "common" | "uncommon" | "rare" | "epic";
  /** Максимальный размер стака, 1–64. */
  maxStackSize?: number;
  /** Зачаровываемость (переопределение getEnchantmentValue). */
  enchantability?: number;
  /** Скорость разрушения блоков предметом (getDestroySpeed). */
  destroySpeed?: number;
  /** Невосприимчив к огню и лаве. */
  fireResistant?: boolean;
  /** Эффект свечения (isFoil). */
  glow?: boolean;
  /** Строка подсказки при наведении. */
  tooltip?: string;
  /** Текстура, нарисованная в редакторе, в виде data: URL. */
  textureDataUrl?: string;
  /** Своя вкладка творческого режима для этого элемента. */
  creativeTab?: boolean;
  /**
   * Имя своей вкладки творчества (общая для всех элементов с этим именем).
   * Пустая строка или отсутствие — вкладка не создаётся.
   */
  creativeTabName?: string;
  /**
   * Существующая ванильная вкладка, в которую добавить элемент.
   * Значения: building_blocks, colored_blocks, natural_blocks, functional_blocks,
   * redstone_blocks, hotbar, search, tools_and_utilities, combat, food_and_drinks,
   * ingredients, spawn_eggs, op_blocks, inventory.
   */
  vanillaTab?: string;
  /** Форма предметной модели: flat — предмет, tool — инструмент (рука). */
  model?: "flat" | "tool";
  /**
   * Откуда у элемента модель.
   *
   * "generated" (по умолчанию) — процедурная куб-модель с текстурой,
   * которую генератор пересоздаёт при каждом сохранении.
   *
   * "blockbench" — модель и текстуры импортированы из Blockbench
   * (экспорт «Java Block/Item»): при сохранении их файлы не
   * перезаписываются, генератор трогает только Java-класс, блокстейт
   * и таблицу выпадения.
   */
  modelSource?: "generated" | "blockbench";
  // --- Только блок ---
  /** Твёрдость (destroyTime). */
  hardness?: number;
  /** Сопротивление взрыву (explosionResistance). */
  resistance?: number;
  /** Уровень света 0–15 (lightLevel). */
  lightLevel?: number;
  /** Тип звука: wood, stone, metal, grass, glass, sand, gravel. */
  sound?: string;
  /** Инструмент быстрого разрушения — тег mineable (только блок). */
  tool?: "pickaxe" | "axe" | "shovel" | "hoe";
  /** Для выпадения нужен правильный инструмент. */
  requiresCorrectTool?: boolean;
}

export type JdtlsRelease = {
  version: string;
  /** Имя файла дистрибутива, например jdt-language-server-1.61.0-202609031315.tar.gz */
  archiveName: string;
  url: string;
  sha256: string | null;
};