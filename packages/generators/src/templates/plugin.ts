/**
 * Генератор серверного плагина: Paper, Spigot, Purpur или Folia.
 *
 * Проект выглядит как обычный Gradle-проект на Java: плагин собирается
 * в jar и кладётся в plugins сервера. Особенности:
 *  - зависимость compileOnly — api предоставляется самим сервером,
 *    в jar он не нужен и даже вреден (конфликты классов);
 *  - plugin.yml пишется с готовыми значениями, без `${...}`: такие
 *    подстановки в ресурсах не раскрывает ничто, и generate-check
 *    считает их ошибкой;
 *  - координаты api и репозиторий берутся из PLUGIN_CORES: ядра
 *    отличаются только ими, остальной шаблон общий;
 *  - Java-версия — та же, что у модов под эту версию игры.
 */
import { PLUGIN_CORES, type PluginToolchain } from "@mc-ide/core";
import {
  GRADLE_VERSION,
  MOD_VERSION,
  gitignore,
  javaString,
  license,
  packageToPath,
  readme,
  type GeneratedFile,
  type ProjectTemplateContext,
} from "../common.js";

/** Версия Gradle, на которой проверен этот шаблон (как у Fabric). */
export const PLUGIN_GRADLE_VERSION = GRADLE_VERSION;

export function pluginFiles(ctx: ProjectTemplateContext): GeneratedFile[] {
  const toolchain = ctx.toolchain as PluginToolchain;
  const packagePath = packageToPath(ctx.basePackage);

  return [
    { path: "settings.gradle", content: settingsGradle(ctx) },
    { path: "gradle.properties", content: gradleProperties(ctx) },
    { path: "build.gradle", content: buildGradle(toolchain) },
    {
      path: "gradle/wrapper/gradle-wrapper.properties",
      content: wrapperProperties(),
    },
    {
      path: `src/main/java/${packagePath}/${ctx.mainClassName}.java`,
      content: mainClassJava(ctx),
    },
    { path: "src/main/resources/plugin.yml", content: pluginYml(ctx) },
    { path: "LICENSE", content: license(ctx) },
    { path: ".gitignore", content: gitignore() },
    { path: "README.md", content: readme(ctx) },
  ];
}

function settingsGradle(ctx: ProjectTemplateContext): string {
  return [`rootProject.name = '${ctx.gradleProjectName}'`, ""].join("\n");
}

function gradleProperties(ctx: ProjectTemplateContext): string {
  return [
    "# Память для Gradle",
    "org.gradle.jvmargs=-Xmx2G",
    "org.gradle.parallel=true",
    "org.gradle.caching=true",
    "",
    "# Версия плагина",
    `plugin_version=${MOD_VERSION}`,
    "",
    "# Свойства плагина",
    `maven_group=${ctx.basePackage}`,
    `archives_base_name=${ctx.gradleProjectName}`,
    "",
  ].join("\n");
}

function buildGradle(toolchain: PluginToolchain): string {
  const java = toolchain.javaVersion;
  const core = PLUGIN_CORES[toolchain.loader];
  return [
    "plugins {",
    '\tid "java"',
    "}",
    "",
    "version = project.plugin_version",
    "group = project.maven_group",
    "",
    "base {",
    "\tarchivesName = project.archives_base_name",
    "}",
    "",
    "repositories {",
    "\tmavenCentral()",
    "\tmaven {",
    `\t\tname = ${JSON.stringify(core.repositoryName)}`,
    `\t\turl = ${JSON.stringify(core.repositoryUrl)}`,
    "\t}",
    "}",
    "",
    "dependencies {",
    // compileOnly: api предоставляет сам сервер, в jar он не попадает —
    // так принято в плагинах, иначе конфликтуют классы.
    `\tcompileOnly ${JSON.stringify(`${core.group}:${core.artifact}:${toolchain.pluginApiVersion}`)}`,
    "}",
    "",
    "tasks.withType(JavaCompile).configureEach {",
    `\tit.options.release = ${java}`,
    "}",
    "",
    "java {",
    `\tsourceCompatibility = JavaVersion.VERSION_${java}`,
    `\ttargetCompatibility = JavaVersion.VERSION_${java}`,
    "}",
    "",
  ].join("\n");
}

function wrapperProperties(): string {
  return [
    "distributionBase=GRADLE_USER_HOME",
    "distributionPath=wrapper/dists",
    `distributionUrl=https\\://services.gradle.org/distributions/gradle-${PLUGIN_GRADLE_VERSION}-bin.zip`,
    "networkTimeout=10000",
    "retries=0",
    "retryBackOffMs=500",
    "validateDistributionUrl=true",
    "zipStoreBase=GRADLE_USER_HOME",
    "zipStorePath=wrapper/dists",
    "",
  ].join("\n");
}

function mainClassJava(ctx: ProjectTemplateContext): string {
  return [
    `package ${ctx.basePackage};`,
    "",
    "import org.bukkit.plugin.java.JavaPlugin;",
    "",
    "public class " + ctx.mainClassName + " extends JavaPlugin {",
    "\t@Override",
    "\tpublic void onEnable() {",
    `\t\tgetLogger().info("${javaString(ctx.name)}: плагин включён");`,
    "\t}",
    "",
    "\t@Override",
    "\tpublic void onDisable() {",
    `\t\tgetLogger().info("${javaString(ctx.name)}: плагин выключен");`,
    "\t}",
    "}",
    "",
  ].join("\n");
}

/**
 * api-version для plugin.yml: major.minor версии игры.
 *
 * Сервер сверяет значение со своей версией и принимает как исторические
 * значения ("1.21"), так и годовые ("26.1") — так пишут существующие
 * плагины. Один сегмент ("26") не принимается.
 */
function apiVersionFor(gameVersion: string): string {
  const [major = "", minor = ""] = gameVersion.split(".");
  return minor ? `${major}.${minor}` : major;
}

function pluginYml(ctx: ProjectTemplateContext): string {
  const toolchain = ctx.toolchain as PluginToolchain;
  // JSON-кавычки — валидный YAML: так название с двоеточием или #
  // не превращает строку в сломанную директиву.
  const lines = [
    `name: ${JSON.stringify(ctx.modId)}`,
    `version: ${JSON.stringify(MOD_VERSION)}`,
    `main: ${ctx.basePackage}.${ctx.mainClassName}`,
    `api-version: ${JSON.stringify(apiVersionFor(toolchain.gameVersion))}`,
    `description: ${JSON.stringify(ctx.name)}`,
  ];
  // Folia помечает совместимость явно; остальные ядра ключ
  // folia-supported не знают и не должны его видеть.
  if (toolchain.loader === "folia") {
    lines.push("folia-supported: true");
  }
  lines.push("");
  return lines.join("\n");
}
