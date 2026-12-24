/**
 * Генератор проекта Fabric.
 *
 * Структура повторяет fabric-example-mod ветки 1.21: там же находятся
 * актуальные ключи Loom (net.fabricmc.fabric-loom-remap) и требования
 * к fabric.mod.json. Расходимся мы только в подстановках.
 */
import { identifierRefFor, needsMappings, type FabricToolchain } from "@mc-ide/core";
import {
  fabricJavaPredicate,
  fabricMinecraftPredicate,
  GRADLE_VERSION,
  gitignore,
  javaString,
  license,
  MOD_LICENSE,
  MOD_VERSION,
  packageToPath,
  readme,
  type GeneratedFile,
  type ProjectTemplateContext,
} from "../common.js";

export function fabricFiles(ctx: ProjectTemplateContext): GeneratedFile[] {
  const toolchain = ctx.toolchain as FabricToolchain;
  const packagePath = packageToPath(ctx.basePackage);
  const javaVersion = toolchain.javaVersion;
  // С 26.1 Minecraft выпускается необфусцированной. Loom переключается на
  // NoRemapMappingConfiguration, и конфигурация mappings должна быть пустой,
  // иначе сборка падает с "Configuration 'mappings' has no dependencies".
  const unobfuscated = !needsMappings(toolchain.gameVersion);

  return [
    {
      path: "settings.gradle",
      content: [
        "pluginManagement {",
        "\trepositories {",
        "\t\tmaven {",
        "\t\t\tname = 'Fabric'",
        "\t\t\turl = 'https://maven.fabricmc.net/'",
        "\t\t}",
        "\t\tmavenCentral()",
        "\t\tgradlePluginPortal()",
        "\t}",
        "}",
        "",
        `rootProject.name = '${ctx.gradleProjectName}'`,
        "",
      ].join("\n"),
    },
    {
      path: "gradle.properties",
      content: gradleProperties(ctx, toolchain),
    },
    {
      path: "build.gradle",
      content: buildGradle(javaVersion, unobfuscated, Boolean(toolchain.fabricApiVersion)),
    },
    {
      path: "gradle/wrapper/gradle-wrapper.properties",
      content: [
        "distributionBase=GRADLE_USER_HOME",
        "distributionPath=wrapper/dists",
        `distributionUrl=https\\://services.gradle.org/distributions/gradle-${GRADLE_VERSION}-bin.zip`,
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
      content: mainClassJava({ ...ctx, toolchain }),
    },
    {
      path: `src/client/java/${packagePath}/client/${ctx.clientClassName}.java`,
      content: clientClassJava(ctx),
    },
    {
      path: "src/main/resources/fabric.mod.json",
      content: fabricModJson(ctx),
    },
    {
      path: `src/main/resources/assets/${ctx.modId}/lang/en_us.json`,
      content: `${JSON.stringify({ [`itemGroup.${ctx.modId}`]: ctx.name }, null, 2)}\n`,
    },
    { path: "LICENSE", content: license(ctx) },
    {
      path: ".gitignore",
      content: gitignore(),
    },
    {
      path: "README.md",
      content: readme(ctx),
    },
  ];
}

function gradleProperties(
  ctx: ProjectTemplateContext,
  toolchain: FabricToolchain,
): string {
  const lines = [
    "# Память для Gradle",
    "org.gradle.jvmargs=-Xmx2G",
    "org.gradle.parallel=true",
    "org.gradle.caching=true",
    "",
    "# Версии Fabric",
    `minecraft_version=${toolchain.gameVersion}`,
    `loader_version=${toolchain.loaderVersion}`,
    `loom_version=${toolchain.loomVersion}`,
    "",
    "# Свойства мода",
    "mod_version=1.0.0",
    `maven_group=${ctx.basePackage}`,
    `archives_base_name=${ctx.gradleProjectName}`,
    "",
    "# Зависимости",
  ];
  if (toolchain.fabricApiVersion) {
    lines.push(`fabric_api_version=${toolchain.fabricApiVersion}`);
  }
  lines.push("");
  return lines.join("\n");
}

function buildGradle(javaVersion: number, unobfuscated: boolean, withFabricApi: boolean): string {
  // На необфусцированных версиях MDK использует обычный fabric-loom:
  // Remap-вариант рассчитан на remapJar, который там просто не нужен.
  const loomPlugin = unobfuscated ? "net.fabricmc.fabric-loom" : "net.fabricmc.fabric-loom-remap";
  // modImplementation прокидывает зависимость в jar, remapJar делает это сам.
  const dep = unobfuscated ? "implementation" : "modImplementation";
  return [
    "plugins {",
    `\tid "${loomPlugin}" version "\${loom_version}"`,
    "\tid \"maven-publish\"",
    "}",
    "",
    "version = project.mod_version",
    `group = project.maven_group`,
    "",
    "base {",
    "\tarchivesName = project.archives_base_name",
    "}",
    "",
    "loom {",
    "\tsplitEnvironmentSourceSets()",
    "",
    "\tmods {",
    "\t\t\"${project.archives_base_name}\" {",
    "\t\t\tsourceSet sourceSets.main",
    "\t\t\tsourceSet sourceSets.client",
    "\t\t}",
    "\t}",
    "}",
    "",
    "dependencies {",
    '\tminecraft "com.mojang:minecraft:${project.minecraft_version}"',
    ...(unobfuscated ? [] : ["\tmappings loom.officialMojangMappings()"]),
    `\t${dep} "net.fabricmc:fabric-loader:\${project.loader_version}"`,
    "",
    // Строка зависит от свойства fabric_api_version, которое пишется в
    // gradle.properties только вместе с самой зависимостью: без условия
    // сборка падала бы с «Could not get unknown property».
    ...(withFabricApi
      ? [
          "\t// Fabric API — хуки, события, рецепты. Без него мод почти ничего не сможет.",
          `\t${dep} "net.fabricmc.fabric-api:fabric-api:\${project.fabric_api_version}"`,
          "",
        ]
      : []),
    "}",
    "",
    // Блок processResources с expand "version" удалён: fabric.mod.json
    // теперь пишется сразу с готовым значением, а плейсхолдера ${version}
    // в нём больше нет — expand был бы вызовом несуществующего свойства.
    "tasks.withType(JavaCompile).configureEach {",
    `\tit.options.release = ${javaVersion}`,
    "}",
    "",
    "java {",
    "\twithSourcesJar()",
    "",
    `\tsourceCompatibility = JavaVersion.VERSION_${javaVersion}`,
    `\ttargetCompatibility = JavaVersion.VERSION_${javaVersion}`,
    "}",
    "",
    "jar {",
    "\tfrom(\"LICENSE\") {",
    '\t\trename { "${it}_${project.archives_base_name}" }',
    "\t}",
    "}",
    "",
    "publishing {",
    "\tpublications {",
    '\t\tcreate("mavenJava", MavenPublication) {',
    "\t\t\tfrom components.java",
    "\t\t}",
    "\t}",
    "}",
    "",
  ].join("\n");
}

function mainClassJava(
  ctx: ProjectTemplateContext & { toolchain: FabricToolchain },
): string {
  // ResourceLocation переименован в Identifier начиная с 1.21.9
  const id = identifierRefFor(ctx.toolchain.gameVersion);
  return [
    `package ${ctx.basePackage};`,
    "",
    "import net.fabricmc.api.ModInitializer;",
    `import ${id.packageName}.${id.className};`,
    "import org.slf4j.Logger;",
    "import org.slf4j.LoggerFactory;",
    "",
    "public class " + ctx.mainClassName + " implements ModInitializer {",
    `\tpublic static final String MOD_ID = "${ctx.modId}";`,
    "",
    "\tpublic static final Logger LOGGER = LoggerFactory.getLogger(MOD_ID);",
    "",
    "\t@Override",
    "\tpublic void onInitialize() {",
    `\t\tLOGGER.info("${javaString(ctx.name)} загружен");`,
    "\t}",
    "",
    `\tpublic static ${id.className} id(String path) {`,
    `\t\treturn ${id.className}.fromNamespaceAndPath(MOD_ID, path);`,
    "\t}",
    "}",
    "",
  ].join("\n");
}

function clientClassJava(ctx: ProjectTemplateContext): string {
  return [
    `package ${ctx.basePackage}.client;`,
    "",
    "import net.fabricmc.api.ClientModInitializer;",
    "",
    "public class " + ctx.clientClassName + " implements ClientModInitializer {",
    "\t@Override",
    "\tpublic void onInitializeClient() {",
    "\t\t// Клиентская логика: рендер, GUI, обработка ввода.",
    "\t}",
    "}",
    "",
  ].join("\n");
}

function fabricModJson(ctx: ProjectTemplateContext): string {
  const toolchain = ctx.toolchain as FabricToolchain;
  const manifest = {
    schemaVersion: 1,
    id: ctx.modId,
    version: MOD_VERSION,
    name: ctx.name,
    description: `Мод ${ctx.name}`,
    authors: [],
    contact: {},
    license: MOD_LICENSE,
    environment: "*",
    entrypoints: {
      // Имя класса — это FQCN на Java: пакет с точками. Файловый путь с
      // косыми чертами здесь не годится — загрузчик искал бы класс
      // «coal/furnace.CoalFurnace» и падал с ClassNotFoundException.
      main: [`${ctx.basePackage}.${ctx.mainClassName}`],
      client: [`${ctx.basePackage}.client.${ctx.clientClassName}`],
    },
    depends: {
      fabricloader: `>=${toolchain.loaderVersion}`,
      minecraft: fabricMinecraftPredicate(toolchain.gameVersion),
      java: fabricJavaPredicate(toolchain.javaVersion),
      ...(toolchain.fabricApiVersion ? { "fabric-api": "*" } : {}),
    },
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}