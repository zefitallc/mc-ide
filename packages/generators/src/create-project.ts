/**
 * Создание проекта на диске.
 *
 * Gradle wrapper (gradlew, gradlew.bat, gradle-wrapper.jar) не генерируется
 * текстом — jar бинарный, поэтому он скачивается и кладётся рядом с
 * остальными файлами. Версию Gradle берёт генератор соответствующего
 * лоадера, то есть ровно ту, на которой проверен шаблон.
 */
import { mkdir, writeFile, access, chmod } from "node:fs/promises";
import { constants } from "node:fs";
import { join, dirname } from "node:path";
import {
  PLUGIN_CORES,
  httpGetBuffer,
  isPluginLoader,
  isValidDirName,
  isValidModId,
  isValidPackage,
  needsMappings,
  writeManifest,
  type CreateProjectResult,
  type LoaderId,
  type NewProjectRequest,
  type ProjectManifest,
  type Toolchain,
} from "@mc-ide/core";
import {
  GRADLE_VERSION,
  clientClassNameFor,
  mainClassNameFor,
  type GeneratedFile,
  type ProjectTemplateContext,
} from "./common.js";
import { fabricFiles } from "./templates/fabric.js";
import { neoforgeFiles } from "./templates/neoforge.js";
import { datapackFiles } from "./templates/datapack.js";
import { pluginFiles } from "./templates/plugin.js";
import { sandboxFiles } from "./templates/sandbox.js";

export class GenerationError extends Error {
  /** Имя поля намеренно не cause: у Error есть унаследованный cause. */
  readonly reason: unknown;

  constructor(message: string, reason?: unknown) {
    super(message);
    this.name = "GenerationError";
    this.reason = reason;
  }
}

export async function createProject(request: NewProjectRequest): Promise<CreateProjectResult> {
  const problems = validateNewProject(request);
  if (problems.length > 0) {
    throw new GenerationError(problems.join("\n"));
  }

  const projectDir = join(request.parentDir, request.dirName);
  if (await exists(projectDir)) {
    throw new GenerationError(`Папка уже существует: ${projectDir}`);
  }

  const ctx: ProjectTemplateContext = {
    request,
    toolchain: request.toolchain,
    name: request.name,
    modId: request.modId,
    basePackage: request.basePackage,
    mainClassName: mainClassNameFor(request.name),
    clientClassName: clientClassNameFor(request.name),
    gradleProjectName: request.dirName,
  };

  const files = templateFiles(ctx);

  await mkdir(projectDir, { recursive: true });
  try {
    await writeFiles(projectDir, files);
    // У датапака сборки нет по определению — обёртка ему не нужна.
    if (request.toolchain.loader !== "datapack") {
      // У песочницы игра не обфусцирована по той простой причине, что
      // игры в проекте нет; ветка wrapper у неё одна.
      const unobfuscated =
        request.toolchain.loader !== "sandbox" &&
        !needsMappings(request.toolchain.gameVersion);
      await installGradleWrapper(
        projectDir,
        request.toolchain.loader,
        unobfuscated,
      );
    }

    const manifest = buildManifest(request);
    await writeManifest(projectDir, manifest);
    return { path: projectDir, manifest };
  } catch (error) {
    // Не оставляем наполовину созданный проект: на диске он только мешает.
    await removeQuietly(projectDir);
    throw error instanceof GenerationError
      ? error
      : new GenerationError(
          `Не удалось создать проект: ${error instanceof Error ? error.message : String(error)}`,
          error,
        );
  }
}

/**
 * Проверяет запрос на создание проекта и возвращает список претензий.
 *
 * Отдельная функция, а не проверка внутри createProject: те же правила
 * нужны мастеру создания, чтобы подсвечивать поле по ходу набора, а не
 * после нажатия «Создать». Список, а не исключение, — потому что
 * претензий обычно несколько, и пользователю надо видеть их все сразу.
 *
 * Пустой массив означает, что запрос корректен.
 */
export function validateNewProject(request: NewProjectRequest): string[] {
  const problems: string[] = [];
  const loader = request.toolchain?.loader;
  const noun =
    loader === "datapack"
      ? "датапака"
      : loader === "sandbox"
        ? "проекта"
        : isPluginLoader(loader)
          ? "плагина"
          : "мода";

  if (!request.name?.trim()) {
    problems.push(`Укажите название ${noun}`);
  }
  if (!isValidModId(request.modId ?? "")) {
    problems.push(
      loader === "datapack"
        ? `Неверный namespace: только строчные латинские буквы, цифры и подчёркивание, первый символ — буква`
        : `Неверный mod id: только строчные латинские буквы, цифры и подчёркивание, первый символ — буква`,
    );
  }
  if (!isValidDirName(request.dirName ?? "")) {
    problems.push(
      `Неверное имя папки: только латиница, цифры, точка, дефис и подчёркивание`,
    );
  }
  // У датапака Java-пакета нет: поле в мастере скрыто, и требовать его
  // — значило бы блокировать создание заведомо корректного запроса.
  if (loader !== "datapack" && !isValidPackage(request.basePackage ?? "")) {
    problems.push(`Неверный пакет: com.example.mymod, части латиницей через точку`);
  }
  if (!request.parentDir?.trim()) {
    problems.push("Выберите папку для проекта");
  }
  if (!request.toolchain) {
    problems.push("Выберите версию Minecraft");
  }

  return problems;
}

/** Файлы шаблона по типу проекта: каждому лоадеру — свой набор. */
function templateFiles(ctx: ProjectTemplateContext): GeneratedFile[] {
  switch (ctx.request.toolchain.loader) {
    case "fabric":
      return fabricFiles(ctx);
    case "neoforge":
      return neoforgeFiles(ctx);
    case "datapack":
      return datapackFiles(ctx);
    case "sandbox":
      return sandboxFiles(ctx);
    case "paper":
    case "spigot":
    case "purpur":
    case "folia":
      return pluginFiles(ctx);
  }
}

function buildManifest(request: NewProjectRequest): ProjectManifest {
  const manifest: ProjectManifest = {
    schemaVersion: 1,
    name: request.name,
    modId: request.modId,
    loader: request.toolchain.loader,
    basePackage: request.basePackage,
    toolchain: request.toolchain,
    gradleProjectName: request.dirName,
    createdAt: new Date().toISOString(),
    generatedBy: generatedByFor(request.toolchain),
  };
  // У песочницы версии игры нет: поле остаётся отсутствующим, а не
  // пустой строкой — иначе интерфейс показал бы «MC » без версии.
  if (request.toolchain.loader !== "sandbox") {
    manifest.gameVersion = request.toolchain.gameVersion;
  }
  return manifest;
}

/**
 * Формат "<loader>@<версия>" — каким генератором и какой версией
 * зависимости проект создан. Для датапака версии зависимостей нет,
 * поэтому берётся формат пакета: он и есть то, что определяет проект.
 */
function generatedByFor(toolchain: Toolchain): string {
  switch (toolchain.loader) {
    case "fabric":
      return `fabric@loom-${toolchain.loomVersion}`;
    case "neoforge":
      return `neoforge@moddev-${toolchain.moddevGradleVersion}`;
    case "datapack": {
      const minor =
        toolchain.packFormatMinor > 0 ? `.${toolchain.packFormatMinor}` : "";
      return `datapack@pack-${toolchain.packFormat}${minor}`;
    }
    case "sandbox":
      return `sandbox@jdk-${toolchain.javaVersion}`;
    case "paper":
    case "spigot":
    case "purpur":
    case "folia": {
      const core = PLUGIN_CORES[toolchain.loader];
      return `${toolchain.loader}@${core.artifact}-${toolchain.pluginApiVersion}`;
    }
  }
}

async function writeFiles(projectDir: string, files: GeneratedFile[]): Promise<void> {
  for (const file of files) {
    const target = join(projectDir, ...file.path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content, "utf8");
  }
}

/**
 * Источник готового Gradle wrapper (gradlew, gradlew.bat, jar)
 * по типу проекта: ветка MDK для модов и тег gradle/gradle для плагина.
 */
const WRAPPER_BRANCHES: Record<Exclude<LoaderId, "datapack">, { mapped: string; unmapped: string }> = {
  // Ветка 1.21.11 — обфусцированная игра, Loom с remap.
  // Ветка 26.1 — необфусцированная игра, обычный Loom.
  fabric: { mapped: "1.21.11", unmapped: "26.1" },
  neoforge: { mapped: "main", unmapped: "main" },
  // Файлы wrapper — это сам Gradle, лоадер ими не определяется:
  // для плагинов и песочницы берём их с тега той же версии, на которой
  // собраны шаблоны.
  paper: { mapped: `v${GRADLE_VERSION}`, unmapped: `v${GRADLE_VERSION}` },
  spigot: { mapped: `v${GRADLE_VERSION}`, unmapped: `v${GRADLE_VERSION}` },
  purpur: { mapped: `v${GRADLE_VERSION}`, unmapped: `v${GRADLE_VERSION}` },
  folia: { mapped: `v${GRADLE_VERSION}`, unmapped: `v${GRADLE_VERSION}` },
  sandbox: { mapped: `v${GRADLE_VERSION}`, unmapped: `v${GRADLE_VERSION}` },
};

const WRAPPER_TARGETS = ["gradlew", "gradlew.bat", "gradle/wrapper/gradle-wrapper.jar"];

/**
 * Кладёт Gradle wrapper из репозитория MDK. Файлы берутся готовыми,
 * а не генерируются: gradlew — shell-скрипт с платформенными нюансами
 * (переводы строк, executable bit), а gradle-wrapper.jar бинарный.
 * Ветка выбирается по тому, обфусцирована ли игра: у Fabric эти два
 * случая различаются не только настройками Gradle.
 */
async function installGradleWrapper(
  projectDir: string,
  loader: Exclude<LoaderId, "datapack">,
  unobfuscated: boolean,
): Promise<void> {
  const branch = WRAPPER_BRANCHES[loader][unobfuscated ? "unmapped" : "mapped"];
  const base =
    loader === "fabric"
      ? `https://raw.githubusercontent.com/FabricMC/fabric-example-mod/${branch}`
      : loader === "neoforge"
        ? `https://raw.githubusercontent.com/NeoForgeMDKs/MDK-1.21-ModDevGradle/${branch}`
        : `https://raw.githubusercontent.com/gradle/gradle/${branch}`;

  for (const target of WRAPPER_TARGETS) {
    const url = `${base}/${target}`;
    const destination = join(projectDir, ...target.split("/"));
    await mkdir(dirname(destination), { recursive: true });
    try {
      const data = Buffer.from(await httpGetBuffer(url));
      await writeFile(destination, data);
      if (target === "gradlew") {
        await chmod(destination, 0o755).catch(() => {});
      }
    } catch (error) {
      throw new GenerationError(
        `Не удалось скачать Gradle wrapper (${url}). Проверь доступ к GitHub.`,
        error,
      );
    }
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function removeQuietly(path: string): Promise<void> {
  const { rm } = await import("node:fs/promises");
  await rm(path, { recursive: true, force: true }).catch(() => {});
}