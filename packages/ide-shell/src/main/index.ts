/**
 * Главный процесс: окно, IPC, владение ресурсами.
 *
 * Всё, что имеет право трогать файловую систему или запускать процессы,
 * живёт здесь. Renderer получает только узкий типизированный мост,
 * поэтому в нём нет ни fs, ни child_process.
 */
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  type IpcMainInvokeEvent,
} from "electron";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { basename, dirname, extname, join, parse, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { spawn } from "node:child_process";
import {
  ensureAppDirs,
  ensureJdk,
  fetchLoaderOptions,
  paths,
  readManifest,
  suggestDirName,
  suggestModId,
  suggestPackage,
  type ElementSpec,
  type LoaderId,
  type NewProjectRequest,
} from "@mc-ide/core";
import {
  createFabricElement,
  createNeoForgeElement,
  createProject,
  exportBlockbenchProject,
  GenerationError,
  importBlockbenchModel,
  renderSnippets,
  validateNewProject,
} from "@mc-ide/generators";
import { LspService, type LspEvent } from "./lsp-service.js";
import { GradleService, type GradleEvent } from "./gradle-service.js";
import { ShellService, type ShellEvent } from "./shell-service.js";
import { ServerService, type ServerEvent } from "./server-service.js";
import { SandboxService, type SandboxEvent } from "./sandbox-service.js";
import { AiService, type AiEvent } from "./ai-service.js";
import { UpdateService } from "./update-service.js";
import { addRecent, readRecent, removeRecent, type RecentProject } from "./recent.js";
import { openSettingsFile, patchAppearance, readAppearance } from "./settings.js";
import { analyzeJar, decompileJar, scaffoldFromJar, downloadJarFromUrl, downloadJarFromModrinth } from "./jar-service.js";
import { copyFile } from "node:fs/promises";
import { searchProjects, getProject, getProjectVersions, getVersion, setModrinthApiBase, getModrinthApiBase } from "./modrinth-service.js";
import { exportGuiZip, saveGuiExportFile } from "./gui-export-service.js";
import { pickResourcePack, resolveItemTextures } from "./mcassets-service.js";
import type {
  CustomSnippet,
  ElementRecord,
  IpcChannels,
  IpcResult,
  IdeEvent,
  SearchFileHit,
  SearchLineHit,
  SearchResult,
  Snippet,
} from "../shared/api.js";

const lsp = new LspService();
const gradle = new GradleService();
const shellService = new ShellService();
const server = new ServerService();
const sandbox = new SandboxService();
const ai = new AiService();
const update = new UpdateService();

/**
 * Каталоги, из которых renderer имеет право читать файлы.
 * Открытый проект добавляется при его открытии. Всё остальное —
 * системные каталоги и пользовательские документы — недоступны.
 */
const allowedRoots = new Set<string>();

function isPathAllowed(target: string): boolean {
  const full = resolve(target);
  for (const root of allowedRoots) {
    const normalized = resolve(root);
    if (full === normalized || full.startsWith(normalized + sep)) {
      return true;
    }
  }
  return false;
}

function requirePath(target: string): string {
  if (!isPathAllowed(target)) {
    throw new Error(`Доступ к пути запрещён: ${target}`);
  }
  return resolve(target);
}

/** Является ли путь одним из корней, которые пользователь открыл явно. */
function isAllowedRoot(target: string): boolean {
  const full = resolve(target);
  for (const root of allowedRoots) {
    if (full === resolve(root)) {
      return true;
    }
  }
  return false;
}

/**
 * Открывает каталог проекта и разрешает доступ к нему.
 *
 * Это и есть граница доверия: пользователь сам указал папку (через
 * список недавних или диалог). Всё внутри неё доступно, всё снаружи —
 * нет. Проверять разрешение здесь означало бы, что первый же проект
 * открыть невозможно: разрешение ещё не выдано.
 */
function openProjectRoot(target: string): string {
  const full = resolve(target);
  allowedRoots.add(full);
  return full;
}

/** Отправляет событие в окно редактора. */
function send(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(channel, payload);
    }
  }
}

// События сервисов уходят в окно одним каналом: renderer разбирает их
// по полю type, а не по числу подписок на каждый источник.
//
// Преобразование написано через switch, а не склейкой строк, потому что
// union-типы в TypeScript сужаются только по литеральным полям: шаблон
// `${"state"|"log"}` остаётся широким и не проверяется компилятором.
function toIdeEvent(projectDir: string, event: LspEvent | GradleEvent): IdeEvent {
  switch (event.type) {
    case "state":
      return { type: "lsp:state", projectDir, state: event.state };
    case "log":
      return { type: "lsp:log", projectDir, line: event.line };
    case "progress":
      return { type: "lsp:progress", projectDir, progress: event.progress };
    case "diagnostics":
      return {
        type: "lsp:diagnostics",
        projectDir,
        uri: event.uri,
        diagnostics: event.diagnostics,
      };
    case "output":
      return { type: "gradle:output", projectDir, chunk: event.chunk };
    case "exit":
      return { type: "gradle:exit", projectDir, code: event.code };
  }
}

// События консоли команд идут отдельными типами: у Gradle и shell одинаковые
// внутренние имена output/exit, но в интерфейсе их вывод живёт в одной
// консоли, а помечать вывод shell как «gradle:» было бы неверно.
function toShellEvent(projectDir: string, event: ShellEvent): IdeEvent {
  switch (event.type) {
    case "output":
      return { type: "shell:output", projectDir, chunk: event.chunk };
    case "exit":
      return { type: "shell:exit", projectDir, code: event.code };
  }
}

// Вывод сервера ни в коем случае нельзя смешивать с консолью команд:
// у сервера свои события, и renderer закрывает по ним кнопку и статус.
function toServerEvent(projectDir: string, event: ServerEvent): IdeEvent {
  switch (event.type) {
    case "output":
      return { type: "server:output", projectDir, chunk: event.chunk };
    case "exit":
      return { type: "server:exit", projectDir, code: event.code };
  }
}

// Программа из песочницы печатает в ту же консоль, что shell и Gradle,
// но своими событиями: по ним интерфейс знает, что ввод строки теперь
// уходит программе, а не новой команде.
function toSandboxEvent(projectDir: string, event: SandboxEvent): IdeEvent {
  switch (event.type) {
    case "output":
      return { type: "sandbox:output", projectDir, chunk: event.chunk };
    case "exit":
      return { type: "sandbox:exit", projectDir, code: event.code };
  }
}

function toAiEvent(event: AiEvent): IdeEvent {
  switch (event.type) {
    case "chunk":
      return { type: "ai:chunk", text: event.text };
    case "done":
      return { type: "ai:done" };
    case "error":
      return { type: "ai:error", message: event.message };
  }
}

lsp.onAny((projectDir, event) => send("ide:event", toIdeEvent(projectDir, event)));
gradle.onAny((projectDir, event) => send("ide:event", toIdeEvent(projectDir, event)));
shellService.onAny((projectDir, event) => send("ide:event", toShellEvent(projectDir, event)));
server.onAny((projectDir, event) => send("ide:event", toServerEvent(projectDir, event)));
sandbox.onAny((projectDir, event) => send("ide:event", toSandboxEvent(projectDir, event)));
ai.on((event) => send("ide:event", toAiEvent(event)));
update.on((state) => send("ide:event", { type: "update:state", state }));

/**
 * Оборачивает обработчик в Result, чтобы renderer никогда не получал
 * голое исключение: у него нет доступа к стекам главного процесса.
 */
function handle<K extends keyof IpcChannels>(
  channel: K,
  fn: (payload: IpcChannels[K]) => Promise<unknown> | unknown,
): void {
  ipcMain.handle(channel, async (_event: IpcMainInvokeEvent, payload: IpcChannels[K]) => {
    try {
      return { ok: true, value: await fn(payload) } satisfies IpcResult<unknown>;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : `Неизвестная ошибка: ${String(error)}`;
      return { ok: false, error: message } satisfies IpcResult<unknown>;
    }
  });
}

// --- Каталог версий -------------------------------------------------------

handle("catalog:loaderOptions", async ({ loader }) => {
  return await fetchLoaderOptions(loader as LoaderId);
});

// --- Проекты --------------------------------------------------------------

handle("project:suggest", ({ name }) => {
  return {
    dirName: suggestDirName(name),
    modId: suggestModId(name),
    basePackage: suggestPackage(name),
  };
});

handle("project:defaultParent", () => {
  // Путь обязан приходить из главного процесса: относительная строка
  // вроде «Документы» в мастере превратилась бы в проект относительно
  // рабочего каталога самого приложения.
  return app.getPath("documents");
});

handle("project:validate", (request) => {
  // Правила живут в генераторе, а не здесь: мастер подсвечивает поля
  // по ходу набора, и к моменту создаования те же проверки выполняются
  // повторно. Две реализации разъехались бы при первом же изменении.
  const problems = validateNewProject(request);
  return { ok: problems.length === 0, problems };
});

handle("project:create", async (request) => {
  const value = request as NewProjectRequest;
  const result = await createProject(value);
  allowedRoots.add(resolve(result.path));
  await addRecent(toRecent(result.path, result.manifest.name, result.manifest.modId,
    result.manifest.loader, result.manifest.gameVersion));
  return result;
});

handle("project:open", async ({ dir }) => {
  const full = openProjectRoot(dir);
  const manifest = await readManifest(full);
  await addRecent(
    toRecent(full, manifest.name, manifest.modId, manifest.loader, manifest.gameVersion),
  );
  return { path: full, manifest };
});

handle("project:recent", async () => {
  // Несуществующие проекты убираем из списка сразу: иначе каждый
  // запуск повторно проверяет их и предлагает открыть то, чего нет.
  const recent = await readRecent();
  const existing: RecentProject[] = [];
  const missing: string[] = [];
  for (const item of recent) {
    if (await pathExists(item.path)) {
      existing.push(item);
    } else {
      missing.push(item.path);
    }
  }
  for (const path of missing) {
    await removeRecent(path);
  }
  return existing;
});

handle("project:forget", async ({ path }) => {
  // Из списка убирается строго то, что в нём есть: иначе канал
  // превратился бы в способ писать в recent.json по произвольному
  // ключу, а не в команду «забыть проект».
  const target = resolve(path);
  const entry = (await readRecent()).find((item) => resolve(item.path) === target);
  return await removeRecent(entry?.path ?? path);
});

handle("project:delete", async ({ path }) => {
  const full = resolve(path);
  // Удалять можно только то, что пользователь сам когда-то открывал:
  // список недавних и есть белый допустимых путей. Без этой проверки
  // канал позволял бы стереть произвольный каталог по пути из renderer.
  const entry = (await readRecent()).find((item) => resolve(item.path) === full);
  if (!entry) {
    throw new Error("Проект не найден в списке недавних — удалять нечего.");
  }
  // Домашний каталог, каталог данных IDE и корень диска удалять
  // нельзя ни при каких обстоятельствах: это не проект.
  const forbidden = new Set(
    [homedir(), app.getPath("userData"), paths.root, parse(full).root].map((item) =>
      resolve(item),
    ),
  );
  if (forbidden.has(full)) {
    throw new Error(`Удалять «${full}» нельзя: это не папка проекта.`);
  }
  await rm(full, { recursive: true, force: true });
  allowedRoots.delete(full);
  return await removeRecent(entry.path);
});

handle("project:browse", async () => {
  // Выбор папки — только нативный диалог: renderer не может
  // обратиться к файловой системе иначе, чем через главный процесс,
  // а перебирать каталоги вручную пользователю неудобно.
  const result = await dialog.showOpenDialog({
    title: "Куда сохранить проект",
    properties: ["openDirectory", "createDirectory"],
    defaultPath: app.getPath("documents"),
  });
  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0]!;
});

handle("jar:pick", async () => {
  const result = await dialog.showOpenDialog({
    title: "Выбрать JAR-файл",
    properties: ["openFile"],
    filters: [{ name: "JAR", extensions: ["jar"] }],
    defaultPath: app.getPath("downloads"),
  });
  return result.canceled ? null : result.filePaths[0] ?? null;
});

// --- Файлы ----------------------------------------------------------------

handle("fs:readText", async ({ path }) => {
  const full = requirePath(path);
  if (!isTextFile(full)) {
    throw new Error(`Файл ${basename(path)} не текстовый — открыть его для правки нельзя.`);
  }
  return await readFile(full, "utf8");
});

handle("fs:readDataUrl", async ({ path }) => {
  const full = requirePath(path);
  const ext = extname(basename(full)).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(ext)) {
    throw new Error(`Файл ${basename(path)} — не картинка.`);
  }
  const info = await stat(full);
  if (info.size > MAX_IMAGE_BYTES) {
    throw new Error("Картинка больше 8 МБ — во встроенном просмотре её не показать.");
  }
  const data = await readFile(full);
  const mime = ext === ".jpg" ? "jpeg" : ext === ".ico" ? "x-icon" : ext.slice(1);
  return `data:image/${mime};base64,${data.toString("base64")}`;
});

handle("fs:writeDataUrl", async ({ path, dataUrl }) => {
  const full = requirePath(path);
  const ext = extname(basename(full)).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(ext)) {
    throw new Error(`Файл ${basename(path)} — не картинка.`);
  }
  const comma = dataUrl.indexOf(",");
  const data = Buffer.from(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl, "base64");
  if (data.length > MAX_IMAGE_BYTES) {
    throw new Error("Картинка больше 8 МБ — такая не сохранится.");
  }
  await writeFile(full, data);
  return true;
});

handle("fs:writeText", async ({ path, text }) => {
  const full = requirePath(path);
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, text, "utf8");
  return true;
});

handle("fs:list", async ({ dir }) => {
  const full = requirePath(dir);
  const entries = await readdir(full, { withFileTypes: true });
  return entries
    // Служебные каталоги Gradle и сборки засоряют дерево на тысячи файлов
    // и не содержат ничего, что редактируют руками.
    .filter((entry) => !SKIP_DIRS.has(entry.name))
    .map((entry) => ({
      name: entry.name,
      path: join(full, entry.name),
      directory: entry.isDirectory(),
    }))
    .sort((a, b) => {
      // Каталоги выше файлов — так привычнее в проводнике
      if (a.directory !== b.directory) return a.directory ? -1 : 1;
      return a.name.localeCompare(b.name, "ru");
    });
});

handle("fs:search", async ({ projectDir, query, caseSensitive, maxResults }) => {
  const root = requirePath(projectDir);
  const needle = query.trim();
  const empty: SearchResult = { query: needle, files: [], scanned: 0, truncated: false };
  if (needle === "") {
    return empty;
  }
  return await searchProject(
    root,
    needle,
    caseSensitive === true,
    Math.max(1, Math.min(maxResults ?? SEARCH_MAX_RESULTS, SEARCH_MAX_RESULTS)),
  );
});

handle("fs:createFile", async ({ path, text }) => {
  const full = requirePath(path);
  // Перезаписывать существующий файл молча нельзя: действие называется
  // «создать», и пользователь ждёт либо новый файл, либо ошибку.
  if (await pathExists(full)) {
    throw new Error(`Файл ${basename(path)} уже существует.`);
  }
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, text ?? "", "utf8");
  return true;
});

handle("fs:createDir", async ({ path }) => {
  const full = requirePath(path);
  if (await pathExists(full)) {
    throw new Error(`Папка ${basename(path)} уже существует.`);
  }
  await mkdir(full, { recursive: true });
  return true;
});

handle("fs:delete", async ({ path }) => {
  const full = requirePath(path);
  // Корень проекта удалять нельзя: это папка, которую пользователь сам
  // указал при открытии, и её потеря означает потерю всего проекта.
  if (isAllowedRoot(full)) {
    throw new Error("Нельзя удалить корневую папку проекта.");
  }
  await rm(full, { recursive: true, force: true });
  return true;
});

handle("fs:move", async ({ from, to }) => {
  const source = requirePath(from);
  const targetDir = requirePath(to);
  if (isAllowedRoot(source)) {
    throw new Error("Нельзя перемещать корневую папку проекта.");
  }
  const targetInfo = await stat(targetDir).catch(() => null);
  if (!targetInfo?.isDirectory()) {
    throw new Error("Перетаскивать файлы можно только в папку.");
  }
  const normalizedSource = resolve(source).toLowerCase();
  const normalizedTarget = resolve(targetDir).toLowerCase();
  if (
    normalizedTarget === normalizedSource ||
    normalizedTarget.startsWith(normalizedSource + sep)
  ) {
    throw new Error("Нельзя переместить папку внутрь самой себя.");
  }
  const target = join(targetDir, basename(source));
  if (resolve(target) === resolve(source)) {
    return true;
  }
  // Перезапись запрещена: перетаскивание не должно молча уничтожать
  // одноимённый файл в целевой папке.
  if (await pathExists(target)) {
    throw new Error(`В папке уже есть «${basename(source)}».`);
  }
  await rename(source, target);
  return true;
});

handle("shell:openPath", async ({ path }) => {
  const full = requirePath(path);
  const error = await shell.openPath(full);
  if (error) {
    throw new Error(error);
  }
  return true;
});

// --- Блоки и предметы -------------------------------------------------------

handle("elements:create", async ({ projectDir, kind, name, spec, overwrite }) => {
  const full = requirePath(projectDir);
  const manifest = await readManifest(full);
  const createElement =
    manifest.loader === "fabric"
      ? createFabricElement
      : manifest.loader === "neoforge"
        ? createNeoForgeElement
        : null;
  if (!createElement) {
    throw new Error(
      "Создание блоков и предметов работает только в модах Fabric и NeoForge.",
    );
  }
  const result = await createElement({
    projectDir: full,
    modId: manifest.modId,
    basePackage: manifest.basePackage,
    // Сюда попадают только моды Fabric/NeoForge (createElement выше
    // иначе null), и у них версия игры в манифесте обязательна.
    gameVersion: manifest.gameVersion ?? "",
    kind,
    name,
    spec,
    overwrite,
  });
  // Библиотека ведёт себя как журнал: создание и редактирование одинаково
  // кладут актуальную карточку в .mcide/elements.json.
  await saveElementRecord(full, { name, kind, spec: spec ?? {} });
  return result;
});

// --- Библиотека элементов ---------------------------------------------------

/** .mcide/elements.json — журнал свойств элементов этого проекта. */
function libraryPath(projectDir: string): string {
  return join(projectDir, ".mcide", "elements.json");
}

async function readLibrary(projectDir: string): Promise<ElementRecord[]> {
  try {
    const raw = JSON.parse(await readFile(libraryPath(projectDir), "utf8")) as {
      elements?: ElementRecord[];
    };
    return Array.isArray(raw.elements) ? raw.elements : [];
  } catch {
    // Файла нет — проект ещё без элементов.
    return [];
  }
}

async function writeLibrary(projectDir: string, elements: ElementRecord[]): Promise<void> {
  const path = libraryPath(projectDir);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ elements }, null, 2)}\n`, "utf8");
}

/** Вставляет или обновляет запись по имени, сохраняя createdAt. */
async function saveElementRecord(
  projectDir: string,
  input: { name: string; kind: "block" | "item"; spec: ElementSpec },
): Promise<ElementRecord[]> {
  const elements = await readLibrary(projectDir);
  const now = new Date().toISOString();
  const existing = elements.find((record) => record.name === input.name);
  const record: ElementRecord = {
    name: input.name,
    kind: input.kind,
    spec: input.spec,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const next = elements.filter((item) => item.name !== input.name);
  next.push(record);
  next.sort((a, b) => a.name.localeCompare(b.name));
  await writeLibrary(projectDir, next);
  return next;
}

handle("elements:list", async ({ projectDir }) => {
  const full = requirePath(projectDir);
  return { elements: await readLibrary(full) };
});

handle("elements:save", async ({ projectDir, record }) => {
  const full = requirePath(projectDir);
  return { elements: await saveElementRecord(full, record) };
});

handle("elements:remove", async ({ projectDir, name }) => {
  const full = requirePath(projectDir);
  const elements = (await readLibrary(full)).filter((record) => record.name !== name);
  await writeLibrary(full, elements);
  return { elements };
});

// --- Blockbench ----------------------------------------------------------

/**
 * Путь к установленному Blockbench, либо null.
 *
 * Проверяются типичные места установки Windows (установщик и Microsoft
 * Store alias). Ручная установка в другое место переопределяется
 * переменной окружения MC_IDE_BLOCKBENCH.
 */
async function findBlockbench(): Promise<string | null> {
  const candidates: string[] = [];
  const explicit = process.env.MC_IDE_BLOCKBENCH?.trim();
  if (explicit) candidates.push(explicit);
  const localAppData = process.env.LOCALAPPDATA ?? "";
  for (const name of ["Blockbench", "blockbench"]) {
    candidates.push(join(localAppData, "Programs", name, "Blockbench.exe"));
    candidates.push(join(localAppData, "Microsoft", "WindowsApps", `${name}.exe`));
  }
  const programFiles = process.env.PROGRAMFILES ?? "";
  for (const name of ["Blockbench", "blockbench"]) {
    candidates.push(join(programFiles, name, "Blockbench.exe"));
  }
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (info.isFile()) return candidate;
    } catch {
      // Такого пути нет — пробуем следующий.
    }
  }
  return null;
}

// --- Заготовки кода ---------------------------------------------------------

/** .mcide/snippets.json — заготовки, добавленные пользователем. */
function snippetsPath(projectDir: string): string {
  return join(projectDir, ".mcide", "snippets.json");
}

async function readCustomSnippets(projectDir: string): Promise<CustomSnippet[]> {
  try {
    const raw = JSON.parse(await readFile(snippetsPath(projectDir), "utf8")) as {
      snippets?: CustomSnippet[];
    };
    if (!Array.isArray(raw.snippets)) {
      return [];
    }
    // Пользовательский JSON: пропускаем всё, что не строка, иначе одна
    // опечатка в файле убрала бы из панели половину заготовок.
    return raw.snippets.filter(
      (item): item is CustomSnippet =>
        item !== null &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        typeof item.group === "string" &&
        typeof item.code === "string",
    );
  } catch {
    // Файла нет — у проекта пока нет своих заготовок.
    return [];
  }
}

async function writeCustomSnippets(
  projectDir: string,
  snippets: CustomSnippet[],
): Promise<void> {
  const path = snippetsPath(projectDir);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ snippets }, null, 2)}\n`, "utf8");
}

/** Имя файла класса из кода заготовки: className задан, но доверять полю
 *  нельзя — в JSON могли положить строку с расширением или путём. */
function snippetFileName(snippet: CustomSnippet): string {
  const name = snippet.className || snippet.title;
  const cleaned = name.replace(/[^A-Za-z0-9_]/g, "");
  // Класс обязан начинаться с заглавной буквы — иначе javac его не увидит.
  const pascal = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  return `${pascal || "Snippet"}.java`;
}

/** Список заготовок проекта: встроенные и свои. */
async function listSnippets(projectDir: string): Promise<Snippet[]> {
  const manifest = await readManifest(projectDir);
  const builtin = renderSnippets({
    loader: manifest.loader,
    basePackage: manifest.basePackage,
    modId: manifest.modId,
    // У песочницы версии игры нет, а встроенных заготовок для неё и
    // быть не может: renderSnippets вернёт пустой список.
    gameVersion: manifest.gameVersion ?? "",
  }).map((snippet) => ({ ...snippet, custom: false }));
  const custom: Snippet[] = (await readCustomSnippets(projectDir)).map((snippet) => ({
    id: snippet.id,
    title: snippet.title,
    group: snippet.group,
    description: snippet.description ?? "",
    className: snippetFileName(snippet).replace(/\.java$/, ""),
    code: snippet.code,
    custom: true,
    needsBlockstate: false,
    // Своя заготовка кладётся в main: source set выбирает её автор.
    // Угадывать по тексту означало бы искать в строках пакет
    // net.minecraft.client и ошибаться на упоминании в комментарии.
    sourceSet: "main" as const,
  }));
  // Свои заготовки идут после встроенных и своей группы: пользователь
  // дописывает список в конце, и порядок в файле остаётся его.
  return [...builtin, ...custom];
}

handle("snippets:list", async ({ projectDir }) => {
  const full = requirePath(projectDir);
  return { snippets: await listSnippets(full) };
});

handle("snippets:save", async ({ projectDir, snippet }) => {
  const full = requirePath(projectDir);
  if (!snippet.id.trim() || !snippet.title.trim() || !snippet.code.trim()) {
    throw new Error("Заготовке нужны название и код.");
  }
  const existing = await readCustomSnippets(full);
  const next = [...existing.filter((item) => item.id !== snippet.id), snippet];
  await writeCustomSnippets(full, next);
  return { snippets: await listSnippets(full) };
});

handle("snippets:remove", async ({ projectDir, id }) => {
  const full = requirePath(projectDir);
  const next = (await readCustomSnippets(full)).filter((item) => item.id !== id);
  await writeCustomSnippets(full, next);
  return { snippets: await listSnippets(full) };
});

handle("snippets:insert", async ({ projectDir, snippet }) => {
  const full = requirePath(projectDir);
  const manifest = await readManifest(full);
  // Заготовки с Java-кодом есть у модов и плагинов. Датапак — папка с
  // JSON и mcfunction, Java в ней не компилируется, и файл туда
  // положить некуда.
  if (manifest.loader === "datapack") {
    throw new Error("Заготовки с Java-кодом доступны в модах и плагинах, но не в датапаках.");
  }
  // Код из буфера обмена пользователю не доверяем: класс берём из
  // подтверждённого поля, а не из первого совпадения в тексте.
  const fileName = snippetFileName(snippet);
  const className = fileName.replace(/\.java$/, "");
  const source = snippet.code.includes(`class ${className}`)
    ? snippet.code
    : // Заготовка без имени класса (например, отрывок): добавляем обёртку,
      // иначе javac не найдёт ни одного типа и проект не соберётся.
      `package ${manifest.basePackage}.snippets;\n\n${snippet.code}\n`;
  // Клиентский код обязан лежать в src/client/java: в classpath
  // src/main/java серверная часть игры, и обращения к Minecraft или
  // к ClientTickEvents не компилировались бы вовсе.
  const dir = join(
    full,
    "src",
    snippet.sourceSet === "client" ? "client" : "main",
    "java",
    ...manifest.basePackage.split("."),
    "snippets",
  );
  const path = join(dir, fileName);
  if (await pathExists(path)) {
    throw new Error(`Файл ${fileName} уже есть — переименуйте заготовку или удалите его.`);
  }
  await mkdir(dir, { recursive: true });
  await writeFile(path, source, "utf8");
  return { created: [path] };
});

handle("blockbench:importModel", async ({ projectDir, kind, name }) => {
  const full = requirePath(projectDir);
  const manifest = await readManifest(full);
  // Файл выбирает нативный диалог: renderer не получает путей извне
  // проекта, а главный процесс не считает их частью доверенного корня.
  const picked = await dialog.showOpenDialog({
    title: "Модель из Blockbench (экспорт Java Block/Item)",
    properties: ["openFile"],
    filters: [{ name: "Модель Blockbench (JSON)", extensions: ["json"] }],
    defaultPath: app.getPath("documents"),
  });
  if (picked.canceled || picked.filePaths.length === 0) {
    return { canceled: true };
  }
  const result = await importBlockbenchModel({
    projectDir: full,
    modId: manifest.modId,
    kind,
    name,
    modelJsonPath: picked.filePaths[0]!,
  });
  // Существующий элемент помечаем как использующий модель Blockbench,
  // чтобы сохранение из диалога не заменило её процедурной. Для нового
  // элемента запись ещё не создана — пометку проставит создание.
  const existing = (await readLibrary(full)).find((record) => record.name === name);
  if (existing) {
    await saveElementRecord(full, {
      name: existing.name,
      kind: existing.kind,
      spec: { ...existing.spec, modelSource: "blockbench" },
    });
  }
  return { canceled: false, imported: result.written, missingTextures: result.missingTextures };
});

handle("blockbench:open", async ({ projectDir, kind, name }) => {
  const full = requirePath(projectDir);
  const manifest = await readManifest(full);
  const bbmodelPath = await exportBlockbenchProject({
    projectDir: full,
    modId: manifest.modId,
    kind,
    name,
  });
  const appPath = await findBlockbench();
  if (appPath) {
    // Отвязываем процесс: Blockbench живёт своей жизнью и не должен
    // умирать вместе с IDE (и наоборот).
    const child = spawn(appPath, [bbmodelPath], { detached: true, stdio: "ignore" });
    child.unref();
  } else {
    // Приложения нет — выделяем файл в проводнике, чтобы его можно
    // было открыть в Blockbench вручную (Файл → Открыть).
    shell.showItemInFolder(bbmodelPath);
  }
  return { bbmodelPath, opened: appPath !== null, appPath };
});

handle("blockbench:discard", async ({ projectDir, files }) => {
  const full = requirePath(projectDir);
  // Импорт для ещё не созданного элемента мог быть отменён вместе с
  // диалогом: файлы были записаны раньше времени и должны исчезнуть.
  for (const file of files) {
    const target = resolve(full, file);
    if (target === full || !target.startsWith(full + sep)) continue;
    await rm(target, { force: true });
  }
  return true;
});

// --- JAR / аддоны ---------------------------------------------------------

handle("jar:analyze", async ({ jarPath }) => {
  const full = resolve(jarPath);
  return await analyzeJar(full);
});

handle("jar:decompile", async ({ jarPath, outDir, decompiler }) => {
  const full = resolve(jarPath);
  return await decompileJar(full, outDir, decompiler);
});

handle("jar:download", async ({ url, projectId, versionId }) => {
  if (url) {
    return await downloadJarFromUrl(url);
  }
  if (projectId || versionId) {
    return await downloadJarFromModrinth(projectId || "", versionId);
  }
  throw new Error("Не указан URL или projectId для скачивания JAR");
});

handle("modrinth:search", async (params) => {
  return await searchProjects(params as any);
});

handle("modrinth:getProject", async ({ idOrSlug }) => {
  return await getProject(idOrSlug);
});

handle("modrinth:getVersions", async ({ idOrSlug }) => {
  return await getProjectVersions(idOrSlug);
});

handle("modrinth:getVersion", async ({ versionId }) => {
  return await getVersion(versionId);
});

handle("modrinth:downloadVersion", async ({ versionId }) => {
  const v = await getVersion(versionId);
  const file = v.files?.find((f: any) => f.primary) || v.files?.[0];
  if (!file?.url) throw new Error("У версии нет файла для скачивания");
  const outDir = join(process.cwd(), "downloads");
  await mkdir(outDir, { recursive: true });
  const { downloadFile } = await import("./jar-service.js");
  // @ts-ignore
  await (downloadFile as any)(file.url, join(outDir, file.filename));
  return { savedPath: join(outDir, file.filename) };
});

handle("modrinth:setApiBase", ({ base }) => {
  setModrinthApiBase(base);
  return { ok: true, base: getModrinthApiBase() };
});

handle("modrinth:getApiBase", () => {
  return { base: getModrinthApiBase() };
});

handle("modrinth:createAddonFromVersion", async ({ versionId, targetLoader, projectName }) => {
  const v = await getVersion(versionId);
  const file = v.files?.find((f: any) => f.primary) || v.files?.[0];
  if (!file?.url) throw new Error("У версии нет файла для скачивания");
  const outDir = join(process.cwd(), "downloads");
  await mkdir(outDir, { recursive: true });
  const { downloadFile, scaffoldFromJar } = await import("./jar-service.js");
  const saved = join(outDir, file.filename);
  // @ts-ignore
  await (downloadFile as any)(file.url, saved);
  const loader = targetLoader || (v.loaders?.includes("fabric") ? "fabric" : v.loaders?.includes("neoforge") ? "neoforge" : v.loaders?.some((l: string) => ["paper", "spigot", "purpur", "folia"].includes(l)) ? (v.loaders.find((l: string) => l === "paper" || l === "purpur" || l === "folia") || "paper") : "paper");
  const res = await scaffoldFromJar({ jarPath: saved, targetLoader: loader as any, projectName });
  return { savedPath: saved, ...res };
});

handle("addon:scaffoldFromJar", async ({ jarPath, projectDir, targetLoader, projectName }) => {
  const fullJar = resolve(jarPath);
  return await scaffoldFromJar({ jarPath: fullJar, projectDir, targetLoader, projectName });
});

// --- Сервер: свойства и плагины -------------------------------------------

handle("server:props:get", async ({ projectDir }) => {
  const full = requirePath(projectDir);
  const propsPath = join(full, "run", "server", "server.properties");
  try {
    const raw = await readFile(propsPath, "utf8");
    const res: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
      const l = line.trim();
      if (!l || l.startsWith("#") || l.startsWith("!")) continue;
      const idx = l.indexOf("=");
      if (idx < 0) continue;
      res[l.slice(0, idx).trim()] = l.slice(idx + 1).trim();
    }
    return res;
  } catch {
    return {};
  }
});

handle("server:props:set", async ({ projectDir, props }) => {
  const full = requirePath(projectDir);
  const dir = join(full, "run", "server");
  await mkdir(dir, { recursive: true });
  const propsPath = join(dir, "server.properties");
  const lines: string[] = [];
  for (const [k, v] of Object.entries(props)) {
    lines.push(`${k}=${v}`);
  }
  await writeFile(propsPath, lines.join("\n") + "\n", "utf8");
  return true;
});

handle("server:plugins:list", async ({ projectDir }) => {
  const full = requirePath(projectDir);
  const pluginsDir = join(full, "run", "server", "plugins");
  try {
    const entries = await readdir(pluginsDir, { withFileTypes: true });
    const res: Array<{ fileName: string; name: string; enabled: boolean; size: number }> = [];
    for (const e of entries) {
      if (!e.isFile()) continue;
      const name = e.name;
      if (name.endsWith(".jar")) {
        const p = join(pluginsDir, name);
        const st = await stat(p).catch(() => null);
        res.push({ fileName: name, name: name.replace(/\.jar$/, ""), enabled: true, size: st?.size || 0 });
      } else if (name.endsWith(".jar.disabled")) {
        const p = join(pluginsDir, name);
        const st = await stat(p).catch(() => null);
        res.push({ fileName: name, name: name.replace(/\.jar\.disabled$/, ""), enabled: false, size: st?.size || 0 });
      }
    }
    return res;
  } catch {
    return [];
  }
});

handle("server:plugins:toggle", async ({ projectDir, fileName, enable }) => {
  const full = requirePath(projectDir);
  const pluginsDir = join(full, "run", "server", "plugins");
  if (enable) {
    if (fileName.endsWith(".jar.disabled")) {
      const from = join(pluginsDir, fileName);
      const to = join(pluginsDir, fileName.replace(/\.jar\.disabled$/, ".jar"));
      await rename(from, to);
    }
  } else {
    if (fileName.endsWith(".jar")) {
      const from = join(pluginsDir, fileName);
      const to = join(pluginsDir, fileName + ".disabled");
      await rename(from, to);
    }
  }
  return true;
});

handle("server:plugins:copy", async ({ projectDir, jarPath }) => {
  const full = requirePath(projectDir);
  const pluginsDir = join(full, "run", "server", "plugins");
  await mkdir(pluginsDir, { recursive: true });
  const target = join(pluginsDir, basename(jarPath));
  if (await pathExists(target)) {
    throw new Error(`Плагин ${basename(jarPath)} уже существует в plugins. Удалите или переименуйте его перед копированием.`);
  }
  await copyFile(jarPath, target);
  return { copiedTo: target };
});

// --- GUI-студия: экспорт --------------------------------------------------

handle("gui:exportZip", async ({ defaultName, files, defaultDir }) => {
  return await exportGuiZip({ defaultName, files, defaultDir });
});

handle("gui:saveExportFile", async ({ defaultName, content, encoding, defaultDir }) => {
  return await saveGuiExportFile({ defaultName, content, encoding, defaultDir });
});

// --- GUI-студия: настоящие текстуры Minecraft ------------------------------

handle("mcassets:resolve", async ({ names, packPath }) => {
  return await resolveItemTextures(names, packPath);
});

handle("mcassets:pick", async () => {
  return await pickResourcePack();
});

// --- Gradle ---------------------------------------------------------------

handle("gradle:run", async ({ projectDir, task, runtimeJava }) => {
  const full = requirePath(projectDir);
  await gradle.run(full, task, runtimeJava);
  return true;
});

handle("gradle:stop", ({ projectDir }) => {
  gradle.stop(requirePath(projectDir));
  return true;
});

// --- Консоль команд -------------------------------------------------------

handle("shell:run", ({ projectDir, command }) => {
  // Путь обязан быть открытым проектом; сама команда — произвольная:
  // пользователь запускает её от своего имени, как в терминале.
  shellService.run(requirePath(projectDir), command);
  return true;
});

handle("shell:stop", ({ projectDir }) => {
  shellService.stop(requirePath(projectDir));
  return true;
});

// --- Песочница ------------------------------------------------------------

handle("sandbox:run", async ({ projectDir }) => {
  const full = requirePath(projectDir);
  // Версию Java берём из манифеста: renderer не должен решать, какой
  // JDK запускать, — это знание живёт в главном процессе.
  const manifest = await readManifest(full);
  if (manifest.toolchain.loader !== "sandbox") {
    throw new Error("Запуск программы доступен только в песочнице Java.");
  }
  await sandbox.start(full, manifest.toolchain.javaVersion);
  return true;
});

handle("sandbox:stop", ({ projectDir }) => {
  sandbox.stop(requirePath(projectDir));
  return true;
});

handle("sandbox:input", ({ projectDir, text }) => {
  return sandbox.write(requirePath(projectDir), text);
});

// --- Сервер ---------------------------------------------------------------

handle("server:start", async ({ projectDir }) => {
  const full = requirePath(projectDir);
  await server.start(full);
  return true;
});

handle("server:stop", ({ projectDir }) => {
  server.stop(requirePath(projectDir));
  return true;
});

// --- Нейросеть ------------------------------------------------------------

handle("ai:state", () => {
  return ai.getState();
});

handle("ai:configure", (settings) => {
  return ai.configure(settings);
});

handle("ai:chat", async ({ messages }) => {
  await ai.chat(messages);
  return true;
});

handle("ai:stop", () => {
  ai.stop();
  return true;
});

// --- Языковой сервер ------------------------------------------------------

handle("lsp:start", async ({ projectDir, javaMajor }) => {
  const full = requirePath(projectDir);
  // JDK может быть ещё не скачана: JDT LS стартует сразу при открытии
  // проекта, а первая сборка — позже и позже её же и скачает.
  const javaHome = (await ensureJdk(javaMajor)).home;
  await lsp.start(full, javaHome);
  return true;
});

handle("lsp:stop", async ({ projectDir }) => {
  await lsp.stop(requirePath(projectDir));
  return true;
});

handle("lsp:open", ({ projectDir, uri, text }) => {
  lsp.open(requirePath(projectDir), uri, text);
  return true;
});

handle("lsp:change", ({ projectDir, uri, version, text }) => {
  lsp.change(requirePath(projectDir), uri, version, text);
  return true;
});

handle("lsp:save", ({ projectDir, uri, text }) => {
  lsp.save(requirePath(projectDir), uri, text);
  return true;
});

handle("lsp:close", ({ projectDir, uri }) => {
  lsp.close(requirePath(projectDir), uri);
  return true;
});

handle("lsp:completion", ({ projectDir, uri, line, character }) => {
  return lsp.completion(requirePath(projectDir), uri, line, character);
});

handle("lsp:hover", ({ projectDir, uri, line, character }) => {
  return lsp.hover(requirePath(projectDir), uri, line, character);
});

handle("lsp:definition", ({ projectDir, uri, line, character }) => {
  return lsp.definition(requirePath(projectDir), uri, line, character);
});

// --- Обновления ------------------------------------------------------------

handle("update:check", async () => {
  await update.check();
  return true;
});

handle("update:download", async ({ url }) => {
  await update.download(url);
  return true;
});

handle("update:install", ({ path }) => {
  update.quitAndInstall(path);
  return true;
});

handle("update:state", () => {
  return update.getState();
});

handle("update:pick", async () => {
  // Файл выбирает главный процесс: renderer не получает путей извне
  // доверенных корней, и установщик лежит именно вне их.
  const picked = await dialog.showOpenDialog({
    title: "Установщик mc-ide",
    properties: ["openFile"],
    filters: [{ name: "Установщик", extensions: ["exe"] }],
  });
  const file = picked.canceled ? null : (picked.filePaths[0] ?? null);
  if (file === null) {
    return { picked: false };
  }
  update.useLocalInstaller(file);
  return { picked: true };
});

// --- Служебное ------------------------------------------------------------

handle("app:version", () => {
  return app.getVersion();
});

handle("app:openSettingsFile", async () => {
  return await openSettingsFile();
});

// --- Оформление ------------------------------------------------------------

handle("settings:get", async () => {
  return await readAppearance();
});

handle("settings:set", async ({ patch }) => {
  return await patchAppearance(patch);
});

const TEXT_EXTENSIONS = new Set([
  ".java", ".json", ".json5", ".gradle", ".properties", ".toml", ".xml",
  ".yml", ".yaml", ".txt", ".md", ".mcmeta", ".cfg", ".accesswidener",
  ".gitignore", ".gitattributes", ".java.template",
  ".mcfunction", ".lang", ".snbt", ".py", ".sh", ".bat", ".cmd", ".ps1",
  ".c", ".h", ".cpp", ".hpp", ".cs", ".csv", ".tsv", ".svg", ".ini",
  ".editorconfig", ".npmrc", ".env", ".lockfile", ".kt", ".kts",
  "license", "changelog", "makefile", "dockerfile",
]);

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico"]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

// Пределы поиска. Без них запрос по проекту после первой сборки
// читает десятки тысяч файлов и замирает на десятки секунд, а
// выдача всё равно никто не пролистает.
const SEARCH_MAX_RESULTS = 300;
const SEARCH_SCAN_LIMIT = 20000;
const SEARCH_MAX_FILE_BYTES = 2 * 1024 * 1024;
const SEARCH_MAX_LINES_PER_FILE = 50;
const SEARCH_MAX_LINE_LENGTH = 300;

const SKIP_DIRS = new Set([
  "build", ".gradle", ".git", ".idea", ".vscode", "run", "runs", "out", "bin",
]);

/**
 * Редактируется ли файл как текст.
 *
 * Отдельная проверка по имени, а не только по расширению: у файлов
 * вроде .gitignore и LICENSE расширения в понимании path.extname нет
 * вовсе — оно вернёт пустую строку, и такой файл сочли бы бинарным.
 */
function isTextFile(path: string): boolean {
  const name = basename(path).toLowerCase();
  return TEXT_EXTENSIONS.has(extname(name)) || TEXT_EXTENSIONS.has(name);
}

function toRecent(
  path: string,
  name: string,
  modId: string,
  loader: string,
  gameVersion?: string,
): RecentProject {
  const project: RecentProject = {
    path,
    name,
    modId,
    loader,
    openedAt: new Date().toISOString(),
  };
  // У песочницы версии игры нет — поля просто не будет, и интерфейс
  // не покажет «Minecraft » с пустым хвостом.
  if (gameVersion) {
    project.gameVersion = gameVersion;
  }
  return project;
}

/**
 * Поиск по проекту: и в именах файлов, и в строках внутри них.
 *
 * Обход шириной в очередь, а не рекурсией: каталогов в проекте после
 * сборки сотни, а глубина вложенности доходит до двадцати — рекурсия
 * на таком дереве упирается в лимит стека.
 *
 * Служебные каталоги пропускаются теми же именами, что и в дереве
 * файлов: в build/ копии исходников, которые пользователь не
 * редактирует, и поиск по ним выдал бы десятки дублей.
 */
async function searchProject(
  root: string,
  needle: string,
  caseSensitive: boolean,
  maxResults: number,
): Promise<SearchResult> {
  const files: SearchFileHit[] = [];
  const queue: string[] = [root];
  let scanned = 0;
  let truncated = false;

  while (queue.length > 0) {
    const dir = queue.shift()!;
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          queue.push(full);
        }
        continue;
      }
      if (!entry.isFile() || !isTextFile(full)) {
        continue;
      }
      scanned++;
      if (scanned > SEARCH_SCAN_LIMIT) {
        truncated = true;
        break;
      }
      const lines = await findInFile(full, needle, caseSensitive);
      const nameMatch = contains(entry.name, needle, caseSensitive);
      if (nameMatch || lines.length > 0) {
        files.push({ path: full, relativePath: full.slice(root.length + 1), nameMatch, lines });
      }
      if (files.length >= maxResults) {
        truncated = true;
        break;
      }
    }
    if (truncated) {
      break;
    }
  }

  return { query: needle, files, scanned, truncated };
}

/**
 * Совпавшие строки файла.
 *
 * Пустой массив означает «в содержимом не нашлось» — но файл при
 * этом мог попасть в выдачу по имени.
 */
async function findInFile(
  path: string,
  needle: string,
  caseSensitive: boolean,
): Promise<SearchLineHit[]> {
  try {
    // Размер проверяется до чтения: файлы на десятки мегабайт
    // (шрифты, Jar-подобные тексты) иначе тянули бы в память целиком.
    const info = await stat(path);
    if (info.size > SEARCH_MAX_FILE_BYTES) {
      return [];
    }
    const content = await readFile(path, "utf8");
    const hits: SearchLineHit[] = [];
    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length && hits.length < SEARCH_MAX_LINES_PER_FILE; index++) {
      const text = lines[index]!;
      const at = text.toLowerCase().indexOf(needle.toLowerCase());
      if (at >= 0 && (!caseSensitive || text.includes(needle))) {
        hits.push({ line: index + 1, text: trimForResult(text), columns: [at] });
      }
    }
    return hits;
  } catch {
    // Нечитаемый файл (занят другим процессом, битая кодировка) не
    // должен обрывать весь поиск — он просто не даёт совпадений.
    return [];
  }
}

/** Содержимое строки для выдачи: длинную обрезаем с многоточием. */
function trimForResult(text: string): string {
  const collapsed = text.replace(/\t/g, "  ").trimStart();
  return collapsed.length > SEARCH_MAX_LINE_LENGTH
    ? `${collapsed.slice(0, SEARCH_MAX_LINE_LENGTH)}…`
    : collapsed;
}

/** Сравнение строк с учётом регистра. */
function contains(haystack: string, needle: string, caseSensitive: boolean): boolean {
  return caseSensitive
    ? haystack.includes(needle)
    : haystack.toLowerCase().includes(needle.toLowerCase());
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

// --- Окно -----------------------------------------------------------------

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: "#1e1e1e",
    title: "mc-ide",
    webPreferences: {
      preload: join(__dirname, "../preload/index.mjs"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  window.once("ready-to-show", () => window.show());
  window.webContents.setWindowOpenHandler(({ url }) => {
    // Внешние ссылки открываем в браузере, а не внутри IDE
    void shell.openExternal(url);
    return { action: "deny" };
  });

  if (process.env["ELECTRON_RENDERER_URL"]) {
    void window.loadURL(process.env["ELECTRON_RENDERER_URL"]);
  } else {
    void window.loadFile(join(__dirname, "../renderer/index.html"));
  }
  return window;
}

app.whenReady().then(() => {
  ensureAppDirs();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  // Игра, сервер и Gradle должны умереть вместе с IDE, иначе останется
  // висеть процесс JVM на десятки гигабайт.
  gradle.stopAll();
  shellService.stopAll();
  server.stopAll();
  sandbox.stopAll();
  ai.stop();
  void lsp.stopAll();
});

/** Диагностика: IDE не должна падать молча. */
process.on("uncaughtException", (error) => {
  console.error("Необработанная ошибка главного процесса:", error);
  send("ide:event", {
    type: "catalog:error",
    message: error instanceof Error ? error.message : String(error),
  });
});

export { paths, GenerationError };
