import { PLUGIN_CORES } from "@mc-ide/core";
import type {
  DatapackToolchain,
  FabricToolchain,
  NeoForgeToolchain,
  NewProjectRequest,
  PluginToolchain,
  Toolchain,
} from "@mc-ide/core";

/** Один файл в дереве генерируемого проекта. */
export type GeneratedFile = {
  /** Путь относительно корня проекта, через прямой слэш. */
  path: string;
  content: string;
  /** Файл нужно положить как бинарный (gradle-wrapper.jar). */
  binary?: boolean;
};

export type ProjectTemplateContext = {
  request: NewProjectRequest;
  toolchain: Toolchain;
  name: string;
  modId: string;
  basePackage: string;
  /** Имя класса точки входа, например MyMod */
  mainClassName: string;
  /** Имя класса клиентской точки входа */
  clientClassName: string;
  gradleProjectName: string;
};

/**
 * Версия и лицензия мода по умолчанию.
 *
 * Объявлены здесь, потому что нужны обоим лоадерам сразу в двух местах
 * — в gradle.properties и в манифесте мода. Развести их по шаблонам
 * значило бы однажды получить мод, который Gradle собирает как 1.0.0, а
 * загрузчик показывает как ${version}.
 */
export const MOD_VERSION = "1.0.0";
export const MOD_LICENSE = "All Rights Reserved";

/**
 * Версия Gradle, на которой проверены шаблоны без лоадера: плагины и
 * песочница. У модов версия приходит от Loom/ModDevGradle, а здесь
 * выбирать не из чего — только Gradle и JDK.
 */
export const GRADLE_VERSION = "9.7.1";

/** Имя класса точки входа из имени мода в CamelCase. */
export function mainClassNameFor(name: string): string {
  const parts = name.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  const camel = parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("");
  return /^[A-Za-z]/.test(camel) ? camel : `Mod${camel}`;
}

/** Имя класса клиентской точки входа: <Имя>Client */
export function clientClassNameFor(name: string): string {
  return `${mainClassNameFor(name)}Client`;
}

/**
 * Экранирование для мест, куда попадает название мода.
 *
 * Название — произвольный текст пользователя: с кавычками, апострофами
 * и переносами строк. Без экранирования каждый формат ломается по-своему:
 * Java не компилируется, TOML не читается загрузчиком, properties
 * обрезают значение по первому неэкранированному спецсимволу.
 */

/** Строка в Java-литерале: Мод "Крутой" -> Мод \"Крутой\". */
export function javaString(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r\n?/g, "\\n")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
}

/** Текст внутри Java-комментария: закрывающая последовательность «звёздочка-слэш» оборвала бы его раньше времени. */
export function javaComment(value: string): string {
  return value.replace(/\*\//g, "* /");
}

/** Значение в .properties: `#`, `!`, `=`, `:` и перевод строки — с бэкслешем. */
export function propertiesValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/[#!=:]/g, "\\$&")
    .replace(/\r\n?/g, "\\n")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
}

/**
 * Значение в TOML.
 *
 * Базовая строка TOML совместима с JSON по экранированию для всех
 * случаев, с которыми мы встречаемся, поэтому используется
 * JSON.stringify. Одинарные (литеральные) строки не годятся: в них
 * нельзя экранировать апостроф, а название мода его может содержать.
 */
export function tomlString(value: string): string {
  return JSON.stringify(value);
}

/** Путь к пакету как директория: com/example/mymod */
export function packageToPath(basePackage: string): string {
  return basePackage.split(".").join("/");
}

/**
 * Диапазон версий Minecraft в формате Maven: 1.21.11 -> [1.21.11,1.22).
 *
 * Только для NeoForge: neoforge.mods.toml разбирает диапазоны сам и в
 * другой форме их не понимает. У Fabric своя форма — см.
 * fabricMinecraftPredicate, и путать их нельзя.
 */
export function neoforgeMinecraftRange(gameVersion: string): string {
  const parts = gameVersion.split(".");
  const major = parts[0]!;
  const minor = parts[1];
  if (major === "1" && minor !== undefined) {
    const nextMinor = String(Number.parseInt(minor, 10) + 1);
    return `[${gameVersion},1.${nextMinor})`;
  }
  const nextMajor = String(Number.parseInt(major, 10) + 1);
  return `[${gameVersion},${nextMajor})`;
}

/**
 * Требование Fabric к версии Minecraft: 26.1 -> "~26.1".
 *
 * Форма из официального MDK, и она не заменяемая: загрузчик версии
 * 0.19.5 не принимает для Minecraft maven-диапазон "[26.1,27)" — игра
 * падает при запуске с сообщением «требуется [26.1,27), а доступна
 * 26.1», хотя диапазон верный на вид. Тильда означает ту же серию,
 * что и maven-диапазон, но в понятной загрузчику записи.
 */
export function fabricMinecraftPredicate(gameVersion: string): string {
  return `~${gameVersion}`;
}

/** Требование Fabric к major-версии Java: 25 -> ">=25". */
export function fabricJavaPredicate(javaVersion: number): string {
  return `>=${javaVersion}`;
}

/** Общий .gitignore для проектов mc-ide. */
export function gitignore(): string {
  return [
    "# Gradle",
    "build/",
    ".gradle/",
    "",
    "# Запуски и IDE",
    "run/",
    "runs/",
    ".idea/",
    "*.iml",
    ".vscode/",
    "",
    "# mc-ide",
    ".mc-ide/",
    "",
    "# Система",
    ".DS_Store",
    "Thumbs.db",
    "",
  ].join("\n");
}

/**
 * LICENSE генерируемого проекта.
 *
 * На него ссылается build.gradle у Fabric (from("LICENSE")) и поле
 * license в манифестах — файл должен существовать, иначе сборка
 * молча кладёт в jar лишнего ничего, а лицензия объявлена, но не приложена.
 */
export function license(ctx: ProjectTemplateContext): string {
  return [
    `Copyright (c) ${new Date().getFullYear()} ${ctx.name}`,
    "",
    `${MOD_LICENSE}.`,
    "",
  ].join("\n");
}

/**
 * Общий README, чтобы новый проект не начинался с пустоты.
 *
 * Секции «Сборка» и «Запуск» честны для каждого типа: у датапака их
 * нет вообще, у плагина нет запуска игры — есть jar и plugins.
 */
export function readme(ctx: ProjectTemplateContext): string {
  switch (ctx.toolchain.loader) {
    case "datapack":
      return datapackReadme(ctx);
    case "sandbox":
      return sandboxReadme(ctx);
    case "paper":
    case "spigot":
    case "purpur":
    case "folia":
      return pluginReadme(ctx);
    case "fabric":
    case "neoforge":
      return modReadme(ctx);
  }
}

function modReadme(ctx: ProjectTemplateContext): string {
  const loader =
    ctx.toolchain.loader === "fabric"
      ? `Fabric (Loom ${(ctx.toolchain as FabricToolchain).loomVersion})`
      : `NeoForge ${(ctx.toolchain as NeoForgeToolchain).neoForgeVersion}`;
  // У модов gameVersion обязательна, но тип Toolchain общий с песочницей:
  // проверка `in` сужает без приведения и не даёт прочитать пустоту.
  const gameVersion = "gameVersion" in ctx.toolchain ? ctx.toolchain.gameVersion : "";
  return [
    `# ${ctx.name}`,
    "",
    `Проект создан в mc-ide. Загрузчик: ${loader}. Minecraft ${gameVersion}.`,
    "",
    "## Сборка",
    "",
    "```bash",
    "./gradlew build          # или gradlew.bat build в Windows",
    "```",
    "",
    "## Запуск",
    "",
    ctx.toolchain.loader === "fabric"
      ? ["```bash", "./gradlew runClient", "```"].join("\n")
      : ["```bash", "./gradlew runClient", "```"].join("\n"),
    "",
    "## Структура",
    "",
    "Код мода — обычный Java, IDE ничего в нём не переписывает.",
    "Файлы, созданные генератором, можно править свободно:",
    "повторная генерация затрагивает только их целиком, а не правки внутри.",
    "",
    "## project.json",
    "",
    "Манифест проекта mc-ide. Зафиксированные в нём версии нужны, чтобы",
    "открыть проект без сети. Правь его руками только если понимаешь, зачем.",
    "",
  ].join("\n");
}

/**
 * README песочницы: обычная Java-программа, а не мод.
 *
 * Главное, что здесь нужно объяснить, — как запустить и как работает
 * ввод: остальные проекты запускаются через игру, а этот — кнопкой
 * на панели и строкой в консоли.
 */
function sandboxReadme(ctx: ProjectTemplateContext): string {
  const java = "javaVersion" in ctx.toolchain ? ctx.toolchain.javaVersion : 21;
  return [
    `# ${ctx.name}`,
    "",
    "Это песочница Java: обычная программа, без Minecraft и загрузчиков.",
    "Так удобно учить язык: код компилируется и запускается сразу.",
    "",
    "## Как запустить",
    "",
    `1. Откройте \`src/main/java/${packageToPath(ctx.basePackage)}/Main.java\`.`,
    "2. Нажмите ▶ на верхней панели (или «Сборка», если нужен только jar).",
    "3. Вывод программы появится в консоли внизу.",
    "",
    "Ввод с клавиатуры работает: когда программа запущена, наберите строку",
    "в поле консоли и нажмите Enter — она уйдёт программе.",
    "",
    "## Где писать код",
    "",
    "Класс с методом `public static void main(String[] args)` — точка входа.",
    "Имя файла должно совпадать с именем класса, а пакет (`package ...`) —",
    "с папками внутри `src/main/java`.",
    "",
    "Подсказки по типам данных, циклам, вводу-выводу и библиотекам —",
    "в панели «Основы Java» на верхней панели.",
    "",
    "## Библиотеки",
    "",
    "Зависимости подключаются в `build.gradle` в блоке `dependencies`,",
    "например:",
    "",
    "```groovy",
    'implementation "com.google.code.gson:gson:2.11.0"',
    "```",
    "",
    "После этого нажмите «Сборка»: Gradle скачает библиотеку, а редактор",
    "получит её классы для подсказок.",
    "",
    `Версия Java: ${java}.`,
    "",
  ].join("\n");
}

/** README датапака: установка — это копирование папки, а не сборка. */
function datapackReadme(ctx: ProjectTemplateContext): string {
  const toolchain = ctx.toolchain as DatapackToolchain;
  const format =
    toolchain.packFormatMinor > 0
      ? `${toolchain.packFormat}.${toolchain.packFormatMinor}`
      : `${toolchain.packFormat}`;
  return [
    `# ${ctx.name}`,
    "",
    `Датапак для Minecraft ${toolchain.gameVersion} (формат пакета ${format}).`,
    "Создан в mc-ide: сборка не нужна, Java не нужна.",
    "",
    "## Установка",
    "",
    "1. Откройте мир и нажмите «Открыть папку мира» (или найдите папку мира вручную).",
    `2. Скопируйте этот проект в подпапку \`datapacks\` мира или упакуйте его в zip —`,
    "   \`pack.mcmeta\` должен лежать в корне архива.",
    "3. В игре выполните \`/reload\` или перезаходите в мир.",
    "",
    "## Структура",
    "",
    "- \`pack.mcmeta\` — формат пакета и описание;",
    `- \`data/${ctx.modId}/function/\` — функции (вызов: \`/function ${ctx.modId}:имя\`);`,
    "- \`data/minecraft/tags/function/load.json\` — подключает функцию load",
    "  к \`#minecraft:load\`, чтобы она выполнялась при загрузке мира.",
    "",
    "## project.json",
    "",
    "Манифест проекта mc-ide. Правь его руками только если понимаешь, зачем.",
    "",
  ].join("\n");
}

/** README серверного плагина: сборка в jar и копирование в plugins. */
function pluginReadme(ctx: ProjectTemplateContext): string {
  const toolchain = ctx.toolchain as PluginToolchain;
  const core = PLUGIN_CORES[toolchain.loader];
  return [
    `# ${ctx.name}`,
    "",
    `Серверный плагин для ${core.title} ${toolchain.gameVersion} (${core.artifact} ${toolchain.pluginApiVersion}).`,
    `Создан в mc-ide. Java ${toolchain.javaVersion}, сборка на Gradle под Java ${toolchain.gradleRuntimeJava}.`,
    "",
    "## Сборка",
    "",
    "```bash",
    "./gradlew build          # или gradlew.bat build в Windows",
    "```",
    "",
    "## Установка на сервер",
    "",
    `Скопируйте \`build/libs/${ctx.gradleProjectName}-1.0.0.jar\``,
    "в папку \`plugins\` сервера и перезапустите сервер.",
    "",
    "## Структура",
    "",
    "- \`src/main/java\` — код плагина, обычный Java: IDE ничего в нём не переписывает;",
    "- \`src/main/resources/plugin.yml\` — имя, версия и точка входа для сервера;",
    "",
    "## project.json",
    "",
    "Манифест проекта mc-ide. Правь его руками только если понимаешь, зачем.",
    "",
  ].join("\n");
}