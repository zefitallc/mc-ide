/**
 * Генератор проекта NeoForge (ModDevGradle).
 *
 * Структура повторяет официальный MDK-1.21-ModDevGradle. Отличия от MDK:
 *  - убран Parchment: версии маппингов Parchment не имеют meta-эндпоинта,
 *    а официальные Mojang-маппинги в ModDevGradle идут по умолчанию
 *  - убран пример-блок и Config.java, чтобы в проекте не лежал мусор
 */
import type { NeoForgeToolchain } from "@mc-ide/core";
import {
  gitignore,
  javaComment,
  javaString,
  license,
  MOD_LICENSE,
  MOD_VERSION,
  neoforgeMinecraftRange,
  packageToPath,
  propertiesValue,
  readme,
  tomlString,
  type GeneratedFile,
  type ProjectTemplateContext,
} from "../common.js";

export const NEOFORGE_GRADLE_VERSION = "9.2.1";

/** Требование к загрузчику NeoForge — как в MDK. */
const LOADER_VERSION_RANGE = "[1,)";

export function neoforgeFiles(ctx: ProjectTemplateContext): GeneratedFile[] {
  const toolchain = ctx.toolchain as NeoForgeToolchain;
  const packagePath = packageToPath(ctx.basePackage);
  const javaVersion = toolchain.javaVersion;

  return [
    {
      path: "settings.gradle",
      content: [
        "pluginManagement {",
        "\trepositories {",
        "\t\tgradlePluginPortal()",
        "\t\tmavenCentral()",
        "\t}",
        "}",
        "",
        "plugins {",
        "\tid 'org.gradle.toolchains.foojay-resolver-convention' version '1.0.0'",
        "}",
        "",
        `rootProject.name = '${ctx.gradleProjectName}'`,
        "",
      ].join("\n"),
    },
    { path: "gradle.properties", content: gradleProperties(ctx, toolchain) },
    { path: "build.gradle", content: buildGradle(javaVersion) },
    {
      path: "gradle/wrapper/gradle-wrapper.properties",
      content: [
        "distributionBase=GRADLE_USER_HOME",
        "distributionPath=wrapper/dists",
        `distributionUrl=https\\://services.gradle.org/distributions/gradle-${NEOFORGE_GRADLE_VERSION}-bin.zip`,
        "networkTimeout=10000",
        "retries=0",
        "retryBackOffMs=500",
        "validateDistributionUrl=true",
        "zipStoreBase=GRADLE_USER_HOME",
        "zipStorePath=wrapper/dists",
        "",
      ].join("\n"),
    },
    {
      path: `src/main/java/${packagePath}/${ctx.mainClassName}.java`,
      content: mainClassJava(ctx),
    },
    {
      path: "src/main/resources/META-INF/neoforge.mods.toml",
      content: modsToml(ctx, toolchain),
    },
    {
      path: `src/main/resources/assets/${ctx.modId}/lang/en_us.json`,
      content: `${JSON.stringify({ [`itemGroup.${ctx.modId}`]: ctx.name }, null, 2)}\n`,
    },
    { path: "LICENSE", content: license(ctx) },
    { path: ".gitignore", content: gitignore() },
    { path: "README.md", content: readme(ctx) },
  ];
}

function gradleProperties(
  ctx: ProjectTemplateContext,
  toolchain: NeoForgeToolchain,
): string {
  return [
    "# Память для Gradle",
    "org.gradle.jvmargs=-Xmx2G",
    "org.gradle.daemon=true",
    "org.gradle.parallel=true",
    "org.gradle.caching=true",
    "",
    "# Версии",
    `minecraft_version=${toolchain.gameVersion}`,
    `neo_version=${toolchain.neoForgeVersion}`,
    `moddevgradle_version=${toolchain.moddevGradleVersion}`,
    `loader_version_range=${LOADER_VERSION_RANGE}`,
    `minecraft_version_range=${neoforgeMinecraftRange(toolchain.gameVersion)}`,
    "",
    "# Свойства мода",
    `mod_id=${ctx.modId}`,
    `mod_name=${propertiesValue(ctx.name)}`,
    `mod_license=${MOD_LICENSE}`,
    `mod_version=${MOD_VERSION}`,
    `mod_group_id=${ctx.basePackage}`,
    "",
  ].join("\n");
}

function buildGradle(javaVersion: number): string {
  return [
    "plugins {",
    "\tid 'java-library'",
    "\tid 'net.neoforged.moddev' version \"${moddevgradle_version}\"",
    "}",
    "",
    "version = mod_version",
    "group = mod_group_id",
    "",
    "base {",
    "\tarchivesName = mod_id",
    "}",
    "",
    "sourceSets.main.resources {",
    "\tsrcDir('src/generated/resources')",
    "}",
    "",
    // Клиентский source set нужен заготовкам кода: обращения к
    // net.minecraft.client не компилируются в src/main/java, где
    // classpath серверный. Без него любая клиентская заготовка
    // выглядела бы рабочей, а ломала сборку только у пользователя.
    "sourceSets {",
    "\tclient {",
    "\t\tcompileClasspath += sourceSets.main.compileClasspath",
    "\t\truntimeClasspath += sourceSets.main.runtimeClasspath",
    "\t}",
    "}",
    "",
    "java.toolchain.languageVersion = JavaLanguageVersion.of(" + javaVersion + ")",
    "",
    "neoForge {",
    "\tversion = project.neo_version",
    "",
    "\t// Официальные Mojang-маппинги используются по умолчанию.",
    "",
    "\truns {",
    "\t\tclient {",
    "\t\t\tclient()",
    "\t\t\tsystemProperty 'neoforge.enabledGameTestNamespaces', project.mod_id",
    "\t\t}",
    "",
    "\t\tserver {",
    "\t\t\tserver()",
    "\t\t\tprogramArgument '--nogui'",
    "\t\t}",
    "",
    "\t\t// Генерация ресурсов: блоки, предметы, рецепты — прямо в src/generated.",
    "\t\tdata {",
    "\t\t\tdata()",
    "\t\t\tprogramArguments.addAll '--mod', project.mod_id, '--all',",
    "\t\t\t\t'--output', file('src/generated/resources/').getAbsolutePath(),",
    "\t\t\t\t'--existing', file('src/main/resources/').getAbsolutePath()",
    "\t\t}",
    "",
    "\t\tconfigureEach {",
    "\t\t\tlogLevel = org.slf4j.event.Level.DEBUG",
    "\t\t}",
    "\t}",
    "",
    "\tmods {",
    '\t\t"${mod_id}" {',
    "\t\t\tsourceSet(sourceSets.main)",
    // sourceSet client включается в тот же мод: иначе заготовки из
    // src/client/java собирались бы, но в игру не попадали бы.
    "\t\t\tsourceSet(sourceSets.client)",
    "\t\t}",
    "\t}",
    "}",
    "",
  ].join("\n");
}

function mainClassJava(ctx: ProjectTemplateContext): string {
  return [
    `package ${ctx.basePackage};`,
    "",
    "import com.mojang.logging.LogUtils;",
    "import net.neoforged.bus.api.IEventBus;",
    "import net.neoforged.fml.common.Mod;",
    "import net.neoforged.fml.ModContainer;",
    "import org.slf4j.Logger;",
    "",
    "/**",
    ` * Точка входа мода ${javaComment(ctx.name)}.`,
    " */",
    `@Mod(${ctx.mainClassName}.MODID)`,
    `public class ${ctx.mainClassName} {`,
    `\tpublic static final String MODID = "${ctx.modId}";`,
    "",
    "\tpublic static final Logger LOGGER = LogUtils.getLogger();",
    "",
    "\tpublic " + ctx.mainClassName + "(IEventBus modEventBus, ModContainer modContainer) {",
    `\t\tLOGGER.info("${javaString(ctx.name)} загружен");`,
    "\t}",
    "}",
    "",
  ].join("\n");
}

/**
 * neoforge.mods.toml с уже подставленными значениями, а не плейсхолдерами.
 *
 * Официальный MDK держит здесь шаблон с `${mod_id}` и поручает их
 * подстановку задаче generateModMetadata. Без неё загрузчик читает
 * `modId = '${mod_id}'` буквально, мод не опознаётся, и запуск падает с
 * «build/classes/java/main is not a valid mod file» — при том, что
 * `gradlew build` проходит. Значения подставляет генератор: он и так
 * единственный, кто их знает, а файл на диске остаётся читаемым и
 * работает в любой IDE, без знания про наш Gradle.
 */
function modsToml(ctx: ProjectTemplateContext, toolchain: NeoForgeToolchain): string {
  return [
    "modLoader = 'javafml'",
    `loaderVersion = '${LOADER_VERSION_RANGE}'`,
    `license = '${MOD_LICENSE}'`,
    "",
    "[[mods]]",
    `modId = '${ctx.modId}'`,
    `version = '${MOD_VERSION}'`,
    // Название — произвольный текст пользователя: одинарные (литеральные)
    // строки TOML не допускают апостроф даже экранированным, поэтому
    // displayName и description пишутся базовыми строками.
    `displayName = ${tomlString(ctx.name)}`,
    "authors = ''",
    `description = ${tomlString(`Мод ${ctx.name}`)}`,
    "",
    `[[dependencies.${ctx.modId}]]`,
    "modId = 'neoforge'",
    "type = 'required'",
    `versionRange = '[${toolchain.neoForgeVersion},)'`,
    "ordering = 'NONE'",
    "side = 'BOTH'",
    "",
    `[[dependencies.${ctx.modId}]]`,
    "modId = 'minecraft'",
    "type = 'required'",
    `versionRange = '${neoforgeMinecraftRange(toolchain.gameVersion)}'`,
    "ordering = 'NONE'",
    "side = 'BOTH'",
    "",
  ].join("\n");
}