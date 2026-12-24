/**
 * Генератор песочницы: обычный Java-проект без Minecraft.
 *
 * Задача режима — учить Java, а не собирать мод, поэтому в шаблоне нет
 * ни загрузчика, ни игры, ни ресурсов. Остаётся ровно то, что нужно
 * компилятору и Gradle: настройки сборки, папка исходников и один
 * работающий класс `Main`, с которого начинается программа.
 *
 * Gradle при этом не лишний: по build.gradle языковой сервер строит
 * classpath, и подсказки в редакторе знают про JDK и подключённые
 * библиотеки. Сборка и запуск идут через него же.
 */
import {
  GRADLE_VERSION,
  gitignore,
  javaComment,
  packageToPath,
  readme,
  type GeneratedFile,
  type ProjectTemplateContext,
} from "../common.js";

/** Имя класса с точкой входа. Для песочницы всегда одно и то же. */
export const SANDBOX_MAIN_CLASS = "Main";

export function sandboxFiles(ctx: ProjectTemplateContext): GeneratedFile[] {
  return [
    { path: "settings.gradle", content: settingsGradle(ctx) },
    { path: "build.gradle", content: buildGradle(ctx) },
    { path: "gradle/wrapper/gradle-wrapper.properties", content: wrapperProperties() },
    {
      path: `src/main/java/${packageToPath(ctx.basePackage)}/${SANDBOX_MAIN_CLASS}.java`,
      content: mainClassJava(ctx),
    },
    { path: ".gitignore", content: gitignore() },
    { path: "README.md", content: readme(ctx) },
  ];
}

function settingsGradle(ctx: ProjectTemplateContext): string {
  return [`rootProject.name = '${ctx.gradleProjectName}'`, ""].join("\n");
}

function buildGradle(ctx: ProjectTemplateContext): string {
  const java = ctx.toolchain.loader === "sandbox" ? ctx.toolchain.javaVersion : 21;
  return [
    "// Обычный Java-проект: здесь нет ни Minecraft, ни загрузчика.",
    "plugins {",
    '\tid "java"',
    "}",
    "",
    `group = '${ctx.basePackage}'`,
    "version = '1.0.0'",
    "",
    "repositories {",
    "\tmavenCentral()",
    "}",
    "",
    "dependencies {",
    "\t// Библиотеки подключаются здесь, например:",
    '\t// implementation "com.google.code.gson:gson:2.11.0"',
    "}",
    "",
    "java {",
    "\ttoolchain {",
    `\t\tlanguageVersion = JavaLanguageVersion.of(${java})`,
    "\t}",
    "}",
    "",
    "tasks.withType(JavaCompile).configureEach {",
    "\t// Без явной кодировки javac на Windows читает файлы в cp1251",
    "\t// и ломает русские строки в выводе программы.",
    '\toptions.encoding = "UTF-8"',
    "}",
    "",
    "// Служебная задача IDE: печатает classpath запуска вместе с путями",
    "// к скачанным библиотекам. По нему «Запустить» вызывает java.",
    'tasks.register("printRuntimeClasspath") {',
    "\tinputs.files(sourceSets.main.runtimeClasspath)",
    "\t// Задача нужна при каждом запуске: кэш Gradle иначе пропустит",
    "\t// её, и IDE не получит classpath.",
    "\toutputs.upToDateWhen { false }",
    '\tdoLast { println "MCIDE_CP=" + sourceSets.main.runtimeClasspath.asPath }',
    "}",
    "",
  ].join("\n");
}

function wrapperProperties(): string {
  return [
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
  ].join("\n");
}

function mainClassJava(ctx: ProjectTemplateContext): string {
  return [
    `package ${ctx.basePackage};`,
    "",
    "/**",
    ` * Точка входа программы «${javaComment(ctx.name)}».`,
    " *",
    " * Запуск — кнопкой ▶ на верхней панели. Всё, что программа",
    " * напечатает, появится в консоли внизу.",
    " */",
    `public class ${SANDBOX_MAIN_CLASS} {`,
    "",
    "\tpublic static void main(String[] args) {",
    '\t\tString name = "Стив";',
    "\t\tint age = 21;",
    "\t\tdouble height = 1.8;",
    "\t\tboolean isProgrammer = true;",
    "",
    "\t\t// println печатает строку и переводит курсор на новую.",
    '\t\tSystem.out.println("Привет, " + name + "!");',
    '\t\tSystem.out.println("Возраст: " + age + ", рост: " + height + " м");',
    '\t\tSystem.out.println("Программист: " + isProgrammer);',
    "",
    "\t\t// Цикл: повторяет блок, пока условие истинно.",
    "\t\tfor (int i = 1; i <= 3; i++) {",
    '\t\t\tSystem.out.println("Строка " + i);',
    "\t\t}",
    "",
    "\t\t// Метод — это именованный блок кода, который можно вызывать.",
    '\t\tSystem.out.println("Сумма 2 и 3: " + add(2, 3));',
    "\t}",
    "",
    "\t/** Складывает два числа и возвращает результат. */",
    "\tstatic int add(int a, int b) {",
    "\t\treturn a + b;",
    "\t}",
    "}",
    "",
  ].join("\n");
}

