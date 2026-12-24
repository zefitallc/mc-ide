/**
 * Состояние интерфейса.
 *
 * Одно окно — один открытый проект. Несколько проектов одновременно в
 * Фазе 0 не поддерживается намеренно: каждый тянет за собой отдельный
 * jdtls с многогигабайтным Gradle-импортом, и две штуки уже спорны.
 */
import { create } from "zustand";
import { call, onIdeEvent } from "./lib/bridge.js";
import { fileExtension, lspUriFromPath, parentPath } from "./lib/uri.js";
import { applyAppearance } from "./lib/theme.js";
import type {
  AiChatMessage,
  AiInfo,
  AppSettings,
  CustomSnippet,
  Diagnostic,
  ElementRecord,
  JavaServerState,
  LoaderId,
  LoaderVersionOption,
  ProjectManifest,
  RecentProject,
  SearchResult,
  ServerProgress,
  Snippet,
  UpdateState,
} from "../shared/api.js";

export type OpenFile = {
  path: string;
  relativePath: string;
  /** Для текста — содержимое, для картинки — data: URL. */
  text: string;
  /** Текст на диске: нужен, чтобы не мешать пользователю его же вводом */
  saved: string;
  version: number;
  dirty: boolean;
  /** Текстовые файлы правятся в Monaco, картинки только показываются. */
  kind: "text" | "image";
};

export type TreeNode = {
  name: string;
  path: string;
  directory: boolean;
  children?: TreeNode[];
  loaded?: boolean;
};

/** Открытое поле ввода для создания файла или папки. */
export type Creating = {
  parentPath: string;
  kind: "file" | "dir";
};

/**
 * Настройки внешнего вида, которые не зависят от темы.
 *
 * Живут в localStorage, а не в settings.json: это состояние конкретного
 * окна и конкретного монитора (размер шрифта, ширина панели, мини-карта).
 * Тема и акцент по-прежнему хранятся в общем файле настроек.
 */
export type UiPreferences = {
  editorFontSize: number;
  consoleFontSize: number;
  sidebarWidth: number;
  minimap: boolean;
  wordWrap: boolean;
  smoothScrolling: boolean;
  highlightActiveLine: boolean;
};

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  editorFontSize: 13,
  consoleFontSize: 12,
  sidebarWidth: 260,
  minimap: false,
  wordWrap: false,
  smoothScrolling: true,
  highlightActiveLine: true,
};

const UI_PREFERENCES_KEY = "mc-ide.uiPreferences";

function clampPreference(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number)
    ? Math.min(max, Math.max(min, Math.round(number)))
    : fallback;
}

function sanitizeUiPreferences(value: Partial<UiPreferences> | null | undefined): UiPreferences {
  const raw = value ?? {};
  return {
    editorFontSize: clampPreference(
      raw.editorFontSize,
      11,
      22,
      DEFAULT_UI_PREFERENCES.editorFontSize,
    ),
    consoleFontSize: clampPreference(
      raw.consoleFontSize,
      10,
      18,
      DEFAULT_UI_PREFERENCES.consoleFontSize,
    ),
    sidebarWidth: clampPreference(
      raw.sidebarWidth,
      200,
      460,
      DEFAULT_UI_PREFERENCES.sidebarWidth,
    ),
    minimap: typeof raw.minimap === "boolean" ? raw.minimap : DEFAULT_UI_PREFERENCES.minimap,
    wordWrap: typeof raw.wordWrap === "boolean" ? raw.wordWrap : DEFAULT_UI_PREFERENCES.wordWrap,
    smoothScrolling:
      typeof raw.smoothScrolling === "boolean"
        ? raw.smoothScrolling
        : DEFAULT_UI_PREFERENCES.smoothScrolling,
    highlightActiveLine:
      typeof raw.highlightActiveLine === "boolean"
        ? raw.highlightActiveLine
        : DEFAULT_UI_PREFERENCES.highlightActiveLine,
  };
}

function loadUiPreferences(): UiPreferences {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(UI_PREFERENCES_KEY) ?? "null");
    return sanitizeUiPreferences(
      raw !== null && typeof raw === "object" ? (raw as Partial<UiPreferences>) : null,
    );
  } catch {
    return { ...DEFAULT_UI_PREFERENCES };
  }
}

function saveUiPreferences(preferences: UiPreferences): void {
  try {
    window.localStorage.setItem(UI_PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // Приватный режим или переполненное хранилище не должны мешать
    // работать: настройки просто не переживут перезапуск.
  }
}

export type ConsoleLine = {
  id: number;
  text: string;
  kind: "output" | "error" | "info" | "success";
};

/** Сообщение в панели нейросети: то же, что AiChatMessage, но без system. */
export type AiChatViewMessage = {
  role: "user" | "assistant";
  text: string;
};

type View = "welcome" | "wizard" | "project";

type State = {
  view: View;

  recent: RecentProject[];

  /** Оформление приложения: тема, акцент и свои темы из settings.json. */
  settings: AppSettings | null;
  /** Открыт ли диалог настроек. */
  settingsOpen: boolean;

  /** Загрузка каталога версий для мастера */
  /** Настройки вида: шрифты, ширина боковой панели, поведение редактора. */
  ui: UiPreferences;
  /** Меняет часть настроек вида и сразу сохраняет их. */
  setUi(patch: Partial<UiPreferences>): void;

  loadingOptions: boolean;
  options: LoaderVersionOption[];
  optionsError: string | null;

  projectDir: string | null;
  manifest: ProjectManifest | null;

  tree: TreeNode[];
  expanded: Set<string>;
  selected: string | null;
  /** Поле ввода нового файла/папки. null — создание не начато. */
  creating: Creating | null;

  files: OpenFile[];
  activeFile: string | null;

  diagnostics: Map<string, Diagnostic[]>;
  serverState: JavaServerState;
  progress: ServerProgress | null;
  serverLog: string[];

  console: ConsoleLine[];
  gradleRunning: boolean;
  gradleTask: string | null;

  /** Выполняется ли команда в интерактивной консоли. */
  shellRunning: boolean;

  /** Запущен ли сервер плагина (Paper, Folia, Purpur). */
  serverRunning: boolean;

  /** Панель нейросети. */
  aiMessages: AiChatViewMessage[];
  aiStreaming: boolean;
  aiInfo: AiInfo | null;
  /** Показана ли панель нейросети. */
  aiOpen: boolean;
  /** Готовый текст для поля ввода нейросети (из GUI-студии и т.п.). */
  aiPrefill: { id: number; text: string } | null;

  /** Открыта ли GUI-студия (отдельная вкладка поверх рабочего окна). */
  guiStudioOpen: boolean;

  updateState: UpdateState;

  /**
   * Поиск по проекту: строка запроса, найденное и активное совпадение.
   *
   * Живёт в хранилище, а не в панели дерева, потому что совпадение
   * должно пережить перерисовку панели и быть видимым редактору:
   * по нажатию строки результата файл открывается на нужной строке.
   */
  search: {
    query: string;
    result: SearchResult | null;
    busy: boolean;
    /**
     * Подсвеченное совпадение: путь, номер строки с единицы и
     * колонка с нуля. Длина не нужна — она равна длине запроса, и
     * редактор берёт её оттуда.
     */
    active: { path: string; line: number; column: number; length: number } | null;
  };
  setSearchQuery(query: string): void;
  /** Запускает поиск по текущему запросу. */
  runSearch(): Promise<void>;
  /** Снимает запрос и очищает выдачу. */
  clearSearch(): void;
  /** Открывает совпадение: файл, нужная строка, выделение текста. */
  goToMatch(path: string, line: number, column: number): Promise<void>;

  /** Библиотека элементов проекта (.mcide/elements.json). */
  library: ElementRecord[];
  /** Показана ли панель библиотеки. */
  libraryOpen: boolean;
  /** Элемент, чьи характеристики правятся в диалоге. null — создание. */
  editing: ElementRecord | null;

  notice: { kind: "error" | "info"; text: string } | null;

  /** Заготовки кода проекта. */
  snippets: Snippet[];
  /** Показана ли панель заготовок. */
  snippetsOpen: boolean;
  /** Развёрнутые группы заготовок. */
  snippetGroups: Set<string>;
  /** Диалог правки заготовки: открыт ли и какая заготовка (null — новая). */
  snippetDialog: { open: boolean; snippet: CustomSnippet | null };

  /**
   * Работает ли программа из песочницы. Пока true, строка ввода в
   * консоли уходит программе, а не новой shell-команде.
   */
  sandboxRunning: boolean;
  serverPlugins: Array<{ fileName: string; enabled: boolean }>;
  serverProps: Record<string, string>;
  /** Показана ли панель «Основы Java» (имеет смысл только в песочнице). */
  javaBasicsOpen: boolean;
  /** Свёрнутые группы подсказок: по умолчанию все группы раскрыты. */
  javaBasicsClosed: Set<string>;
  /**
   * Запрос на вставку текста в редактор. id растёт, чтобы повторная
   * вставка того же примера срабатывала снова.
   */
  editorInsert: { id: number; text: string } | null;

  setView(view: View): void;
  loadRecent(): Promise<void>;
  /** Читает настройки и применяет оформление. */
  loadSettings(): Promise<void>;
  /** Выбор темы: применяется сразу и пишется в settings.json. */
  setTheme(theme: string): Promise<void>;
  /** Акцентный цвет. null — вернуть цвет темы. */
  setAccent(accent: string | null): Promise<void>;
  setSettingsOpen(open: boolean): void;
  /** Перечитывает заготовки с диска. */
  loadSnippets(): Promise<void>;
  setSnippetsOpen(open: boolean): void;
  toggleSnippetGroup(group: string): void;
  /** Копирует код заготовки в буфер обмена. */
  copySnippet(snippet: Snippet): Promise<void>;
  /** Создаёт файл класса заготовки в проекте. */
  insertSnippet(snippet: Snippet): Promise<void>;
  /** Открывает диалог правки заготовки (null — новая). */
  editSnippet(snippet: Snippet | CustomSnippet | null): void;
  /** Закрывает диалог правки заготовки. */
  closeSnippetDialog(): void;
  /** Сохраняет свою заготовку. */
  saveSnippet(snippet: CustomSnippet): Promise<void>;
  /** Убирает свою заготовку. */
  forgetSnippet(id: string): Promise<void>;
  setJavaBasicsOpen(open: boolean): void;
  toggleJavaBasicsGroup(group: string): void;
  /** Копирует произвольный текст (пример из подсказок) в буфер. */
  copyText(text: string): Promise<void>;
  /** Вставляет текст в позицию курсора открытого Java-файла. */
  insertText(text: string): void;
  loadServerPlugins?(): Promise<void>;
  toggleServerPlugin: (fileName: string, enable: boolean) => Promise<void>;
  copyPluginToServer: (jarPath?: string) => Promise<void>;
  loadServerProps: () => Promise<void>;
  saveServerProps: (props: Record<string, string>) => Promise<void>;
  openServerFolder: () => Promise<void>;
  /** Редактор применил вставку и сбрасывает запрос. */
  consumeEditorInsert(): void;
  /** Запускает программу песочницы: сборка и запуск на JDK проекта. */
  runSandbox(): Promise<void>;
  stopSandbox(): Promise<void>;
  /** Отправляет строку на stdin работающей программы. */
  sendSandboxInput(text: string): Promise<void>;
  /** Убирает проект из списка недавних. Файлы не трогает. */
  forgetRecent(path: string): Promise<void>;
  /** Удаляет папку проекта с диска и убирает его из списка. */
  deleteRecent(path: string): Promise<void>;
  loadOptions(loader: LoaderId): Promise<void>;
  openProject(dir: string): Promise<void>;
  closeProject(): Promise<void>;
  toggleDirectory(node: TreeNode): Promise<void>;
  selectFile(path: string): Promise<void>;
  setActiveFile(path: string): void;
  /**
   * Снимает активное совпадение: редактор уже перешёл к нему.
   *
   * Отдельный шаг, а не часть открытия файла: Monaco не успевает
   * пересчитать высоту строк в тот же тик, когда сменилась модель,
   * и попытка прокрутить к строке сработала бы на прошлой модели.
   */
  consumeActiveMatch(): void;
  updateFileText(path: string, text: string): void;
  saveFile(path: string): Promise<void>;
  closeFile(path: string): void;
  /** Переставляет вкладку на место другой (drag-and-drop). */
  reorderFiles(from: string, to: string): void;
  /** Перемещает файл или папку в каталог дерева перетаскиванием. */
  moveNode(fromPath: string, targetDir: string): Promise<void>;
  setCreating(creating: Creating | null): void;
  /** Перечитывает каталог с диска и раскрывает его в дереве. */
  revealDirectory(dirPath: string): Promise<void>;
  createFile(path: string, text?: string): Promise<void>;
  createDir(path: string): Promise<void>;
  /** Создание в выбранном каталоге или в корне проекта. */
  createHere(kind: "file" | "dir"): Promise<void>;
  remove(path: string): Promise<void>;
  runGradle(task: string): Promise<void>;
  stopGradle(): Promise<void>;
  /** Запускает команду пользователя в каталоге проекта. */
  runShellCommand(command: string): Promise<void>;
  stopShell(): Promise<void>;
  /** Запускает сервер плагина: ядро и eula готовит главный процесс. */
  startServer(opts?: { autoBuild?: boolean }): Promise<void>;
  stopServer(): Promise<void>;
  aiLoadState(): Promise<void>;
  aiConfigure(settings: { baseUrl: string; apiKey?: string; model: string }): Promise<void>;
  aiSend(text: string): Promise<void>;
  aiStop(): Promise<void>;
  setAiOpen(open: boolean): void;
  /** Подставить текст в поле ввода нейросети и открыть её панель. */
  prefillAi(text: string): void;
  /** Панель забрала заготовку текста. */
  consumeAiPrefill(): void;
  setGuiStudioOpen(open: boolean): void;
  /** Сохраняет нарисованную текстуру в файл (PNG, бинарник, не текст). */
  saveImageDataUrl(path: string, dataUrl: string): Promise<boolean>;
  appendConsole(text: string, kind?: ConsoleLine["kind"]): void;
  clearConsole(): void;
  showNotice(kind: "error" | "info", text: string): void;
  dismissNotice(): void;
  /** Перечитывает библиотеку элементов с диска. */
  loadLibrary(): Promise<void>;
  setLibraryOpen(open: boolean): void;
  /** Открывает диалог характеристик поверх созданного элемента. */
  editElement(record: ElementRecord): void;
  /** Сбрасывает режим редактирования (диалог снова «новый элемент»). */
  clearEditing(): void;
  /** Убирает запись из библиотеки; файлы элемента не трогает. */
  forgetElement(name: string): Promise<void>;
};

/**
 * Файл, ради которого имеет смысл будить языковой сервер.
 *
 * В дереве проекта лежат json, properties и gradle — они открываются
 * для правки, но отправлять их в JDT LS незачем: сервер не знает таких
 * языков и честно сообщит об этом в консоль, засор её ошибками.
 */
const JAVA_EXTENSION = ".java";

function isJavaPath(path: string): boolean {
  return path.toLowerCase().endsWith(JAVA_EXTENSION);
}

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico"]);

function isImagePath(path: string): boolean {
  return IMAGE_EXTENSIONS.has(fileExtension(path));
}

/** Ищет узел дерева по пути. */
function findNode(nodes: TreeNode[], path: string): TreeNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    if (node.children) {
      const found = findNode(node.children, path);
      if (found) return found;
    }
  }
  return null;
}

/** Заменяет узел дерева по пути, не трогая остальных. */
function updateNode(
  nodes: TreeNode[],
  path: string,
  fn: (node: TreeNode) => TreeNode,
): TreeNode[] {
  return nodes.map((node) => {
    if (node.path === path) return fn(node);
    if (node.children) {
      return { ...node, children: updateNode(node.children, path, fn) };
    }
    return node;
  });
}

/**
 * Свежий список каталога поверх прежнего: у узлов, которые уже
 * раскрывались, остаются дети и флажок loaded, иначе перечитывание
 * корня схлопнуло бы все раскрытые подкаталоги.
 */
function mergeLoaded(fresh: TreeNode[], existing: TreeNode[]): TreeNode[] {
  return fresh.map((node) => {
    const old = existing.find((item) => item.path === node.path);
    return old?.loaded ? { ...node, children: old.children, loaded: true } : node;
  });
}

let consoleId = 0;
let consoleBuffer: string[] = [];
let consoleTimer: number | null = null;

/**
 * Gradle сыпет вывод кусками без переводов строк. Копим и режем сами.
 *
 * Род строк не задаётся здесь: кусочек может прийти из середины
 * сообщения об ошибке, и помечать его заранее нечем. Разметку делает
 * вызывающий код, когда уже знает, откуда кусок.
 */
function pushConsoleChunk(text: string): string[] {
  consoleBuffer.push(text);
  const joined = consoleBuffer.join("");
  const parts = joined.split(/\r?\n/);
  consoleBuffer = [parts.pop() ?? ""];
  return parts.filter((line) => line !== "");
}

/**
 * Строка, в конец которой дописывается вывод программы песочницы.
 *
 * Обычный вывод идёт построчно, а программе нужен терминал: приглашение
 * `Имя: ` печатается без перевода строки, и ответ пользователя должен
 * оказаться на той же строке, а не следующей.
 */
let sandboxLine: number | null = null;

function appendSandboxChunk(chunk: string): void {
  useIdeStore.setState((state) => {
    const next = [...state.console];
    chunk.split("\n").forEach((part, index) => {
      if (index === 0 && sandboxLine !== null) {
        const at = next.findIndex((line) => line.id === sandboxLine);
        if (at >= 0) {
          next[at] = { ...next[at]!, text: next[at]!.text + part };
          return;
        }
      }
      const id = consoleId++;
      next.push({ id, text: part, kind: "output" });
      sandboxLine = id;
    });
    return { console: next.length > 5000 ? next.slice(-5000) : next };
  });
}

export const useIdeStore = create<State>((set, get) => ({
  view: "welcome",
  recent: [],
  settings: null,
  settingsOpen: false,
  ui: loadUiPreferences(),
  loadingOptions: false,
  options: [],
  optionsError: null,
  projectDir: null,
  manifest: null,
  tree: [],
  expanded: new Set(),
  selected: null,
  creating: null,
  files: [],
  activeFile: null,
  diagnostics: new Map(),
  serverState: "stopped",
  progress: null,
  serverLog: [],
  console: [],
  gradleRunning: false,
  gradleTask: null,
  shellRunning: false,
  serverRunning: false,
  aiMessages: [],
  aiStreaming: false,
  aiInfo: null,
  aiOpen: false,
  aiPrefill: null,
  guiStudioOpen: false,
  updateState: { type: "idle" },
  search: { query: "", result: null, busy: false, active: null },
  library: [],
  libraryOpen: false,
  editing: null,
  notice: null,
  snippets: [],
  snippetsOpen: false,
  snippetGroups: new Set(),
  snippetDialog: { open: false, snippet: null },
  sandboxRunning: false,
  javaBasicsOpen: false,
  javaBasicsClosed: new Set(),
  editorInsert: null,
  serverPlugins: [],
  serverProps: {},
  setView: (view) => set({ view }),

  loadRecent: async () => {
    try {
      set({ recent: await call("project:recent") });
    } catch {
      set({ recent: [] });
    }
  },

  loadSettings: async () => {
    try {
      const settings = await call("settings:get");
      set({ settings });
      applyAppearance(settings);
    } catch {
      // Без файла настроек интерфейс должен остаться рабочим:
      // оформление просто останется тем, что задано в CSS.
      set({ settings: null });
    }
  },

  setTheme: async (theme) => {
    try {
      const settings = await call("settings:set", { patch: { theme } });
      set({ settings });
      applyAppearance(settings);
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  setAccent: async (accent) => {
    try {
      const settings = await call("settings:set", { patch: { accent } });
      set({ settings });
      applyAppearance(settings);
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  setSettingsOpen: (open) => set({ settingsOpen: open }),

  setUi: (patch) => {
    const ui = sanitizeUiPreferences({ ...get().ui, ...patch });
    saveUiPreferences(ui);
    set({ ui });
  },

  forgetRecent: async (path) => {
    try {
      set({ recent: await call("project:forget", { path }) });
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  deleteRecent: async (path) => {
    try {
      set({ recent: await call("project:delete", { path }) });
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  loadOptions: async (loader) => {
    set({ loadingOptions: true, optionsError: null });
    try {
      set({
        options: await call("catalog:loaderOptions", { loader }),
        loadingOptions: false,
      });
    } catch (error) {
      set({
        loadingOptions: false,
        optionsError: error instanceof Error ? error.message : String(error),
        options: [],
      });
    }
  },

  openProject: async (dir) => {
    try {
      const { path, manifest } = await call(
        "project:open",
        { dir },
      );
      const nodes = await call("fs:list", { dir: path });
      set({
        view: "project",
        projectDir: path,
        manifest,
        tree: nodes,
        expanded: new Set(),
        selected: null,
        creating: null,
        files: [],
        activeFile: null,
        console: [],
        serverLog: [],
        diagnostics: new Map(),
        progress: null,
        serverState: "stopped",
        gradleRunning: false,
        sandboxRunning: false,
        // В песочнице подсказки — часть режима, поэтому панель открыта
        // сразу: иначе о ней никто не догадается, а учиться без неё
        // пришлось бы по внешним источникам.
        javaBasicsOpen: manifest.loader === "sandbox",
        javaBasicsClosed: new Set(),
        editorInsert: null,
        library: [],
        libraryOpen: false,
        editing: null,
        // Запрос из прошлого проекта здесь бы показывал пути, которых
        // в новом проекте нет, и переход по совпадению падал бы.
        search: { query: "", result: null, busy: false, active: null },
      });
      void get().loadRecent();
      void get().loadLibrary();

      // JDT LS поднимается сразу: пока идёт Gradle-импорт, у пользователя
      // есть чем заняться, а к моменту, когда он откроет первый файл,
      // подсказки уже работают. Путь к JDK резолвит главный процесс.
      // У датапака Java-файлов нет по определению — редактор не нужен.
      if ("javaVersion" in manifest.toolchain) {
        await call("lsp:start", {
          projectDir: path,
          javaMajor: manifest.toolchain.javaVersion,
        });
      }

      // В песочнице сразу открываем Main.java: панель «Основы Java»
      // занимает левую часть окна, и без открытого файла первый экран
      // выглядел бы пустым. Если файл переименован, просто оставляем
      // пустой редактор — насильно открывать чужой класс не нужно.
      if (manifest.loader === "sandbox") {
        const javaDir = `${path}/src/main/java/${manifest.basePackage.split(".").join("/")}`;
        const entries: any[] = await (call as any)("fs:list", { dir: javaDir }).catch(() => []);
        const main = entries.find(
          (item: any) => !item.directory && item.name === "Main.java",
        );
        if (main) await get().selectFile(main.path);
      }
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  closeProject: async () => {
    const { projectDir } = get();
    if (projectDir) {
      // Сборку и команду консоли останавливаем обязательно: их процессы
      // пережили бы закрытие проекта и продолжали бы писать в
      // несуществующий редактор, а на рабочем столе осталось бы окно игры.
      await call("gradle:stop", { projectDir }).catch(() => {});
      await call("shell:stop", { projectDir }).catch(() => {});
      await call("server:stop", { projectDir }).catch(() => {});
      await call("sandbox:stop", { projectDir }).catch(() => {});
      await call("lsp:stop", { projectDir }).catch(() => {});
    }
    set({
      view: "welcome",
      projectDir: null,
      manifest: null,
      tree: [],
      expanded: new Set(),
      selected: null,
      creating: null,
      files: [],
      activeFile: null,
      console: [],
      serverLog: [],
      diagnostics: new Map(),
      progress: null,
      serverState: "stopped",
      gradleRunning: false,
      gradleTask: null,
      shellRunning: false,
      serverRunning: false,
      sandboxRunning: false,
      javaBasicsOpen: false,
      editorInsert: null,
      library: [],
      libraryOpen: false,
      editing: null,
      search: { query: "", result: null, busy: false, active: null },
    });
  },

  toggleDirectory: async (node) => {
    const expanded = new Set(get().expanded);
    if (expanded.has(node.path)) {
      expanded.delete(node.path);
      set({ expanded });
      return;
    }
    if (node.loaded) {
      expanded.add(node.path);
      set({ expanded });
      return;
    }
    const children = await call("fs:list", { dir: node.path });
    const apply = (nodes: TreeNode[]): TreeNode[] =>
      nodes.map((item) =>
        item.path === node.path
          ? { ...item, children, loaded: true }
          : { ...item, children: item.children ? apply(item.children) : undefined },
      );
    expanded.add(node.path);
    set((state) => ({ tree: apply(state.tree), expanded }));
  },

  selectFile: async (path) => {
    const existing = get().files.find((file) => file.path === path);
    if (existing) {
      set({ selected: path, activeFile: path });
      return;
    }
    try {
      const { projectDir } = get();
      const relativePath = projectDir ? path.slice(projectDir.length + 1) : path;
      // Картинки не открываются как текст: читаются в data: URL и
      // показываются в отдельном просмотрщике, без Monaco и LSP.
      if (isImagePath(path)) {
        const dataUrl = await call("fs:readDataUrl", { path });
        set((state) => ({
          selected: path,
          activeFile: path,
          files: [
            ...state.files,
            {
              path,
              relativePath,
              text: dataUrl,
              saved: dataUrl,
              version: 1,
              dirty: false,
              kind: "image",
            },
          ],
        }));
        return;
      }
      const text = await call("fs:readText", { path });
      set((state) => ({
        selected: path,
        activeFile: path,
        files: [
          ...state.files,
          { path, relativePath, text, saved: text, version: 1, dirty: false, kind: "text" },
        ],
      }));
      if (projectDir && isJavaPath(path)) {
        void call("lsp:open", { projectDir, uri: lspUriFromPath(path), text });
      }
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  setActiveFile: (path) => set({ activeFile: path }),

  /** Снимает активное совпадение: редактор уже к нему перешёл. */
  consumeActiveMatch: () =>
    set((state) => ({
      search: { ...state.search, active: null },
    })),

  updateFileText: (path, text) => {
    const { projectDir } = get();
    set((state) => ({
      files: state.files.map((file) =>
        file.path === path
          ? {
              ...file,
              text,
              dirty: text !== file.saved,
              // Версия растёт на каждое изменение: сервер использует её
              // для отбрасывания устаревших ответов.
              version: file.version + 1,
            }
          : file,
      ),
    }));
    if (projectDir && isJavaPath(path)) {
      const file = get().files.find((item) => item.path === path);
      if (file) {
        void call("lsp:change", {
          projectDir,
          uri: lspUriFromPath(path),
          version: file.version,
          text,
        });
      }
    }
  },

  saveFile: async (path) => {
    const file = get().files.find((item) => item.path === path);
    if (!file) return;
    try {
      await call("fs:writeText", { path, text: file.text });
      const { projectDir } = get();
      if (projectDir && isJavaPath(path)) {
        // Запись на диск — отдельное событие для языкового сервера:
        // без него он не сверяет файл с диском и не знает о новых ошибках.
        void call("lsp:save", {
          projectDir,
          uri: lspUriFromPath(path),
          text: file.text,
        });
      }
      set((state) => ({
        files: state.files.map((item) =>
          item.path === path ? { ...item, saved: item.text, dirty: false } : item,
        ),
      }));
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  closeFile: (path) => {
    const { projectDir } = get();
    if (projectDir && isJavaPath(path)) {
      void call("lsp:close", { projectDir, uri: lspUriFromPath(path) });
    }
    set((state) => {
      const files = state.files.filter((file) => file.path !== path);
      const activeFile =
        state.activeFile === path ? (files[files.length - 1]?.path ?? null) : state.activeFile;
      return { files, activeFile };
    });
  },

  reorderFiles: (from, to) => {
    if (from === to) return;
    set((state) => {
      const fromIndex = state.files.findIndex((file) => file.path === from);
      const toIndex = state.files.findIndex((file) => file.path === to);
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return {};
      const files = [...state.files];
      const [moved] = files.splice(fromIndex, 1);
      if (!moved) return {};
      files.splice(toIndex, 0, moved);
      return { files };
    });
  },

  moveNode: async (fromPath, targetDir) => {
    const { projectDir, tree } = get();
    if (!projectDir) return;
    const node = findNode(tree, fromPath);
    if (!node) return;
    const fromParent = parentPath(fromPath);
    if (!fromParent || targetDir === fromParent) return;

    const slash = fromPath + "\\";
    const slashAlt = fromPath + "/";
    const isInside = (path: string) =>
      path === fromPath || path.startsWith(slash) || path.startsWith(slashAlt);

    // Папка не может переехать внутрь самой себя: Windows откажет
    // невнятной ошибкой, а проверка на месте объясняет причину.
    if (node.directory && isInside(targetDir)) {
      get().showNotice("error", "Нельзя переместить папку внутрь самой себя.");
      return;
    }

    // Несохранённый код нельзя терять из-за случайного перетаскивания:
    // перемещение закрывает вкладки, поэтому сначала просим сохранить.
    const dirty = get().files.find((file) => isInside(file.path) && file.dirty);
    if (dirty) {
      get().showNotice(
        "error",
        `Сохраните файл «${dirty.relativePath}» перед перемещением (Ctrl+S).`,
      );
      return;
    }

    try {
      await call("fs:move", { from: fromPath, to: targetDir });
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
      return;
    }

    // Открытые файлы переехали на новый путь, и старые вкладки теперь
    // указывали бы в пустоту. Закрываем их; заново открыть — один клик.
    for (const file of [...get().files]) {
      if (isInside(file.path)) get().closeFile(file.path);
    }
    // Раскрытые ветки внутри переехавшей папки потеряли прежние пути.
    set((state) => ({
      expanded: new Set([...state.expanded].filter((path) => !isInside(path))),
    }));

    // Дерево перечитывает обе затронутые папки: исходную (узел исчез)
    // и целевую (узел появился). Остальные раскрытые ветки остаются.
    await get().revealDirectory(fromParent);
    await get().revealDirectory(targetDir);

    const targetName = targetDir.split(/[\\/]/).pop() || targetDir;
    get().showNotice("info", `«${node.name}» перемещён в «${targetName}».`);
  },

  setCreating: (creating) => set({ creating }),

  /**
   * Перечитывает каталог с диска и раскрывает его в дереве.
   *
   * Нужна после любого создания или удаления: дерево хранит детей в
   * памяти и не узнаёт о файлах, появившихся на диске без нашего участия.
   * Если каталога ещё нет в дереве (он не раскрывался), ничего не
   * делаем — раскрывать нечего, и пустой строки не появится.
   */
  revealDirectory: async (dirPath) => {
    const children = await call("fs:list", { dir: dirPath });
    const { projectDir } = get();
    set((state) => {
      // Корень проекта — не узел дерева, его «детьми» является сам массив
      // верхнего уровня. Без этой ветки файлы, созданные в корне, не
      // попадали в дерево до переоткрытия проекта.
      if (dirPath === projectDir) {
        return { tree: mergeLoaded(children, state.tree) };
      }
      if (!findNode(state.tree, dirPath)) return {};
      return {
        tree: updateNode(state.tree, dirPath, (node) => ({
          ...node,
          children: mergeLoaded(children, node.children ?? []),
          loaded: true,
        })),
        expanded: new Set([...state.expanded, dirPath]),
      };
    });
  },

  // --- Поиск по проекту -----------------------------------------------------

  setSearchQuery: (query) =>
    set((state) => ({
      // Запрос меняется — прежняя выдача относилась к другому тексту
      // и показывала бы несуществующие совпадения.
      search: { ...state.search, query, result: query.trim() === "" ? null : state.search.result, active: null },
    })),

  runSearch: async () => {
    const { search, projectDir } = get();
    const query = search.query.trim();
    if (query === "" || projectDir === null) {
      set((state) => ({ search: { ...state.search, result: null, busy: false, active: null } }));
      return;
    }
    set((state) => ({ search: { ...state.search, busy: true } }));
    try {
      const result = await call("fs:search", { projectDir, query });
      set((state) => ({
        // Запрос могли сменить, пока шёл обход: результат чужого
        // запроса показывать нельзя, иначе выдача «мигнёт» сама.
        search:
          state.search.query.trim() === query
            ? { ...state.search, result, busy: false, active: null }
            : { ...state.search, busy: false },
      }));
    } catch (error) {
      set((state) => ({ search: { ...state.search, result: null, busy: false } }));
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  clearSearch: () => set({ search: { query: "", result: null, busy: false, active: null } }),

  goToMatch: async (path, line, column) => {
    const query = get().search.query.trim();
    // Активное совпадение нужно дереву — оно подсвечивает строку в
    // выдаче, — и редактору, который прокручивает к нему файл.
    set((state) => ({
      search: { ...state.search, active: { path, line, column, length: query.length } },
    }));
    // Если файл ещё не открыт, selectFile его прочитает; активная
    // строка применится к модели после переключения вкладки.
    const { activeFile } = get();
    if (activeFile !== path) {
      await get().selectFile(path);
    }
    // Каталог раскрывается после открытия: иначе дерево подсветит
    // файл, которого на экране ещё нет.
    const parent = parentPath(path);
    if (parent) {
      await get().revealDirectory(parent);
    }
    set({ selected: path });
  },

  createFile: async (path, text = "") => {
    try {
      await call("fs:createFile", { path, text });
    } catch (error) {
      // Без этого catch отказ IPC оставался бы неотработанным промисом:
      // пользователь не увидел бы ничего — ни файла, ни ошибки.
      get().showNotice("error", error instanceof Error ? error.message : String(error));
      return;
    }
    const parent = parentPath(path);
    if (parent) await get().revealDirectory(parent);
    await get().selectFile(path);
  },

  createDir: async (path) => {
    try {
      await call("fs:createDir", { path });
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
      return;
    }
    const parent = parentPath(path);
    if (parent) await get().revealDirectory(parent);
  },

  /**
   * Создание в выбранном каталоге или в корне проекта.
   *
   * Выбранный файл не подходит как родитель — тогда создаём в корне.
   * Так кнопка «Новый файл» всегда делает что-то осмысленное.
   */
  createHere: async (kind) => {
    const { selected, tree, projectDir } = get();
    const node = selected ? findNode(tree, selected) : null;
    const target = node?.directory ? node.path : projectDir;
    if (!target) return;
    await get().revealDirectory(target);
    set({ creating: { parentPath: target, kind } });
  },

  remove: async (path) => {
    await call("fs:delete", { path });
    // Удалённый файл или каталог мог быть открыт в редакторе: вкладка
    // с несуществующим файлом только путает. Разделитель зависит от
    // платформы, а пути приходят от главного процесса.
    const prefixes = [`${path}\\`, `${path}/`];
    const isInside = (item: string) =>
      item === path || prefixes.some((prefix) => item.startsWith(prefix));
    for (const file of get().files) {
      if (isInside(file.path)) {
        get().closeFile(file.path);
      }
    }
    // Раскрытые пути внутри удалённого каталога больше не существуют.
    set((state) => ({
      expanded: new Set([...state.expanded].filter((item) => !isInside(item))),
    }));
    const parent = parentPath(path);
    if (parent) await get().revealDirectory(parent);
  },

  runGradle: async (task) => {
    const { projectDir, manifest } = get();
    if (!projectDir || !manifest) return;
    // У датапака Gradle нет: кнопки «Сборка» в панели скрыты, но
    // защита от вызова мимо панели нужна — иначе попытка сборки
    // упала бы непонятной ошибкой.
    if (!("gradleRuntimeJava" in manifest.toolchain)) return;
    set({ gradleRunning: true, gradleTask: task });
    get().appendConsole(`\n$ gradlew ${task}\n`, "info");
    try {
      await call("gradle:run", {
        projectDir,
        task,
        runtimeJava: manifest.toolchain.gradleRuntimeJava,
      });
    } catch (error) {
      set({ gradleRunning: false, gradleTask: null });
      get().appendConsole(
        `${error instanceof Error ? error.message : String(error)}\n`,
        "error",
      );
    }
  },

  stopGradle: async () => {
    const { projectDir } = get();
    if (!projectDir) return;
    await call("gradle:stop", { projectDir }).catch(() => {});
  },

  runShellCommand: async (command) => {
    const { projectDir } = get();
    if (!projectDir || get().shellRunning) return;
    const trimmed = command.trim();
    if (!trimmed) return;
    set({ shellRunning: true });
    get().appendConsole(`\n> ${trimmed}\n`, "info");
    try {
      // Завершение приходит событием shell:exit, результат invoke
      // означает только «процесс запущен».
      await call("shell:run", { projectDir, command: trimmed });
    } catch (error) {
      set({ shellRunning: false });
      get().appendConsole(
        `${error instanceof Error ? error.message : String(error)}\n`,
        "error",
      );
    }
  },

  stopShell: async () => {
    const { projectDir } = get();
    if (!projectDir) return;
    await call("shell:stop", { projectDir }).catch(() => {});
  },

  startServer: async (opts?: { autoBuild?: boolean }) => {
    const { projectDir } = get();
    if (!projectDir || get().serverRunning) return;
    (set as any)({ serverRunning: true, consoleOpen: true });
    get().appendConsole("\n$ mc-ide сервер\n", "info");
    try {
      if (opts?.autoBuild) {
        get().appendConsole("Автосборка перед запуском сервера...\n", "info");
        const manifest = (get() as any).manifest;
        const runtimeJava = manifest?.toolchain?.gradleRuntimeJava ?? 21;
        const buildRes: any = await call("gradle:run", { projectDir, task: "build", runtimeJava });
        if (buildRes && !buildRes.ok) {
          set({ serverRunning: false });
          get().appendConsole((buildRes.error ?? "") + "\n", "error");
          get().showNotice("error", buildRes.error ?? "");
          return;
        }
      }
      // Завершение приходит событием server:exit; invoke значит только
      // «сервер поднят» (или ошибку подготовки — по ней и выходим).
      await call("server:start", { projectDir });
    } catch (error) {
      set({ serverRunning: false });
      get().appendConsole(
        `${error instanceof Error ? error.message : String(error)}\n`,
        "error",
      );
    }
  },

  stopServer: async () => {
    const { projectDir } = get();
    if (!projectDir) return;
    await call("server:stop", { projectDir }).catch(() => {});
  },
  loadServerPlugins: async () => {
    const { projectDir } = get() as any;
    if (!projectDir) return;
    try {
      const res: any = await (call as any)("server:plugins:list", { projectDir });
      if (res?.ok) set({ serverPlugins: res.value } as any);
    } catch {
      // ignore
    }
  },
  toggleServerPlugin: async (fileName: string, enable: boolean) => {
    const { projectDir } = get() as any;
    if (!projectDir) return;
    try {
      await (call as any)("server:plugins:toggle", { projectDir, fileName, enable });
      await (get() as any).loadServerPlugins();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      (get() as any).showNotice("error", message);
    }
  },
  copyPluginToServer: async (jarPath?: string) => {
    const { projectDir } = get() as any;
    if (!projectDir) return;
    try {
      let path = jarPath;
      if (!path) {
        const pick: any = await (call as any)("jar:pick");
        if (pick && !pick.ok) throw new Error(pick.error);
        path = pick?.value;
      }
      if (!path) return;
      const res: any = await (call as any)("server:plugins:copy", { projectDir, jarPath: path });
      if (res && !res.ok) throw new Error(res.error);
      await (get() as any).loadServerPlugins();
      (get() as any).showNotice("info", "Плагин скопирован в run/server/plugins");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      (get() as any).showNotice("error", message);
    }
  },
  loadServerProps: async () => {
    const { projectDir } = get() as any;
    if (!projectDir) return;
    try {
      const res: any = await (call as any)("server:props:get", { projectDir });
      if (res?.ok) set({ serverProps: res.value } as any);
    } catch {
      // ignore
    }
  },
  saveServerProps: async (props: Record<string, string>) => {
    const { projectDir } = get() as any;
    if (!projectDir) return;
    try {
      const res: any = await (call as any)("server:props:set", { projectDir, props });
      if (res && !res.ok) throw new Error(res.error);
      set({ serverProps: props } as any);
      (get() as any).showNotice("info", "server.properties сохранён");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      (get() as any).showNotice("error", message);
    }
  },
  openServerFolder: async () => {
    const { projectDir } = get() as any;
    if (!projectDir) return;
    try {
      const path = `${projectDir}/run/server`;
      await (call as any)("shell:openPath", { path });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      (get() as any).showNotice("error", message);
    }
  },

  aiLoadState: async () => {
    try {
      set({ aiInfo: await call("ai:state") });
    } catch {
      set({ aiInfo: null });
    }
  },

  aiConfigure: async (settings) => {
    set({ aiInfo: await call("ai:configure", settings) });
  },

  aiSend: async (text) => {
    const trimmed = text.trim();
    if (!trimmed || get().aiStreaming) return;
    // Пустых assistant-сообщений (ещё без ответа) в истории быть не
    // должно, а хвост длиннее пары десятков реплик модели не нужен.
    const history = get()
      .aiMessages.filter((m) => m.text !== "")
      .slice(-19)
      .map((m): AiChatMessage => ({ role: m.role, content: m.text }));
    set((state) => ({
      aiMessages: [
        ...state.aiMessages,
        { role: "user", text: trimmed },
        { role: "assistant", text: "" },
      ],
      aiStreaming: true,
    }));
    try {
      await call("ai:chat", { messages: [...history, { role: "user", content: trimmed }] });
    } catch (error) {
      set({ aiStreaming: false });
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  aiStop: async () => {
    await call("ai:stop").catch(() => {});
  },

  setAiOpen: (open) => set({ aiOpen: open }),

  prefillAi: (text) =>
    set((state) => ({
      aiPrefill: { id: (state.aiPrefill?.id ?? 0) + 1, text },
      aiOpen: true,
    })),

  consumeAiPrefill: () => set({ aiPrefill: null }),

  setGuiStudioOpen: (open) => set({ guiStudioOpen: open }),

  saveImageDataUrl: async (path, dataUrl) => {
    try {
      await call("fs:writeDataUrl", { path, dataUrl });
      set((state) => ({
        files: state.files.map((file) =>
          file.path === path ? { ...file, text: dataUrl, saved: dataUrl, dirty: false } : file,
        ),
      }));
      return true;
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
      return false;
    }
  },

  appendConsole: (text, kind = "output") => {
    set((state) => {
      // Поток Gradle может слать тысячи строк: держим последние 5000,
      // иначе память растёт до падения renderer-процесса.
      const next = [...state.console, ...text.split("\n").map((line) => ({
        id: consoleId++,
        text: line,
        kind,
      }))];
      return { console: next.length > 5000 ? next.slice(-5000) : next };
    });
  },

  clearConsole: () => {
    consoleBuffer = [];
    sandboxLine = null;
    set({ console: [] });
  },

  showNotice: (kind, text) => set({ notice: { kind, text } }),
  dismissNotice: () => set({ notice: null }),

  loadLibrary: async () => {
    const { projectDir } = get();
    if (!projectDir) return;
    try {
      const { elements } = await call("elements:list", { projectDir });
      set({ library: elements });
    } catch {
      // Библиотека вспомогательная: её отсутствие не должно блокировать
      // остальной интерфейс.
      set({ library: [] });
    }
  },

  setLibraryOpen: (open) => set({ libraryOpen: open }),

  editElement: (record) => set({ editing: record, libraryOpen: false }),

  clearEditing: () => set({ editing: null }),

  forgetElement: async (name) => {
    const { projectDir } = get();
    if (!projectDir) return;
    try {
      const { elements } = await call("elements:remove", { projectDir, name });
      set({ library: elements });
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  loadSnippets: async () => {
    const { projectDir } = get();
    if (!projectDir) {
      set({ snippets: [] });
      return;
    }
    try {
      set({ snippets: await call("snippets:list", { projectDir }).then((r) => r.snippets) });
    } catch {
      set({ snippets: [] });
    }
  },

  setSnippetsOpen: (open) => {
    set({ snippetsOpen: open });
    if (open) void get().loadSnippets();
  },

  toggleSnippetGroup: (group) => {
    const groups = new Set(get().snippetGroups);
    if (groups.has(group)) {
      groups.delete(group);
    } else {
      groups.add(group);
    }
    set({ snippetGroups: groups });
  },

  copySnippet: async (snippet) => {
    // Буфер обмена в Electron читается только синхронно из обработчика
    // жеста, но navigator.clipender.writeText работает и так: кнопка
    // панели — настоящий пользовательский жест.
    try {
      await navigator.clipboard.writeText(snippet.code);
      get().showNotice("info", `Код «${snippet.title}» скопирован. Вставьте его в файл кода.`);
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  insertSnippet: async (snippet) => {
    const { projectDir } = get();
    if (!projectDir) return;
    try {
      const { created } = await call("snippets:insert", {
        projectDir,
        snippet: {
          id: snippet.id,
          title: snippet.title,
          group: snippet.group,
          description: snippet.description,
          className: snippet.className,
          code: snippet.code,
          // Клиентская заготовка идёт в src/client/java — иначе код с
          // обращениями к Minecraft не скомпилировался бы в общем
          // source set, где в classpath серверная часть игры.
          sourceSet: snippet.sourceSet,
        },
      });
      get().showNotice("info", `Создан файл ${created.length > 0 ? created[0] : "заготовки"}.`);
      await get().revealDirectory(projectDir);
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  editSnippet: (snippet) =>
    set({ snippetDialog: { open: true, snippet: snippet ? { ...snippet } : null } }),

  closeSnippetDialog: () => set({ snippetDialog: { open: false, snippet: null } }),

  saveSnippet: async (snippet) => {
    const { projectDir } = get();
    if (!projectDir) return;
    try {
      const { snippets } = await call("snippets:save", { projectDir, snippet });
      set({ snippets, snippetDialog: { open: false, snippet: null } });
      // Своя заготовка сразу попадает в свою группу: иначе панель
      // выглядела бы пустой после сохранения.
      const groups = new Set(get().snippetGroups);
      groups.add(snippet.group);
      set({ snippetGroups: groups });
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  forgetSnippet: async (id) => {
    const { projectDir } = get();
    if (!projectDir) return;
    try {
      const { snippets } = await call("snippets:remove", { projectDir, id });
      set({ snippets, snippetDialog: { open: false, snippet: null } });
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  setJavaBasicsOpen: (open) => set({ javaBasicsOpen: open }),

  toggleJavaBasicsGroup: (group) => {
    // Хранятся именно свёрнутые группы: новый набор подсказок должен
    // открываться сам, без миграции состояния.
    const closed = new Set(get().javaBasicsClosed);
    if (closed.has(group)) {
      closed.delete(group);
    } else {
      closed.add(group);
    }
    set({ javaBasicsClosed: closed });
  },

  copyText: async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      get().showNotice("info", "Код скопирован в буфер обмена.");
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  insertText: (text) => {
    const { activeFile, files } = get();
    const file = files.find((item) => item.path === activeFile);
    if (!file || file.kind !== "text" || !file.path.toLowerCase().endsWith(".java")) {
      get().showNotice(
        "error",
        "Сначала откройте Java-файл: пример вставляется туда, где стоит курсор.",
      );
      return;
    }
    // id нужен, чтобы вставка одного и того же примера дважды подряд
    // снова сработала: по одному и тому же тексту эффект не отличит
    // повторный запрос от уже обработанного.
    set({ editorInsert: { id: Date.now(), text } });
  },

  consumeEditorInsert: () => set({ editorInsert: null }),

  runSandbox: async () => {
    const { projectDir, manifest, sandboxRunning } = get();
    if (!projectDir || !manifest || sandboxRunning) return;
    if (manifest.toolchain.loader !== "sandbox") return;
    sandboxLine = null;
    set({ sandboxRunning: true });
    get().appendConsole("$ Запуск программы", "info");
    try {
      await call("sandbox:run", { projectDir });
    } catch (error) {
      set({ sandboxRunning: false });
      get().appendConsole(
        `${error instanceof Error ? error.message : String(error)}\n`,
        "error",
      );
    }
  },

  stopSandbox: async () => {
    const { projectDir, sandboxRunning } = get();
    if (!projectDir || !sandboxRunning) return;
    try {
      await call("sandbox:stop", { projectDir });
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },

  sendSandboxInput: async (text) => {
    const { projectDir, sandboxRunning } = get();
    if (!projectDir || !sandboxRunning) return;
    try {
      const sent = await call("sandbox:input", { projectDir, text: text + "\n" });
      if (sent) {
        // Эхо ввода: Scanner сам ничего не печатает, и без него ответ
        // пользователя пропадал бы из консоли бесследно.
        appendSandboxChunk(text + "\n");
      } else {
        get().showNotice(
          "info",
          "Программа ещё собирается — ввод можно будет отправить после запуска.",
        );
      }
    } catch (error) {
      get().showNotice("error", error instanceof Error ? error.message : String(error));
    }
  },
}));

// Подписка на события главного процесса живёт вне компонентов:
// она одна на всё приложение, а не на каждый экран.
onIdeEvent((event) => {
  const state = useIdeStore.getState();

  switch (event.type) {
    case "lsp:state": {
      if (event.projectDir === state.projectDir) {
        useIdeStore.setState({ serverState: event.state });
      }
      break;
    }
    case "lsp:log": {
      if (event.projectDir === state.projectDir) {
        useIdeStore.setState((prev) => ({
          serverLog: [...prev.serverLog, event.line].slice(-400),
        }));
      }
      break;
    }
    case "lsp:progress": {
      if (event.projectDir === state.projectDir) {
        useIdeStore.setState({ progress: event.progress });
      }
      break;
    }
    case "lsp:diagnostics": {
      if (event.projectDir === state.projectDir) {
        useIdeStore.setState((prev) => {
          const diagnostics = new Map(prev.diagnostics);
          diagnostics.set(event.uri, event.diagnostics);
          return { diagnostics };
        });
      }
      break;
    }
    case "gradle:output": {
      if (event.projectDir !== state.projectDir) break;
      for (const line of pushConsoleChunk(event.chunk)) {
        state.appendConsole(line, "output");
      }
      // Частичные строки дописываем в последнюю строку, иначе вывод
      // Gradle распадается на тысячи обрывков.
      scheduleFlush(state.appendConsole);
      break;
    }
    case "gradle:exit": {
      if (event.projectDir !== state.projectDir) break;
      useIdeStore.setState({ gradleRunning: false, gradleTask: null });
      state.appendConsole(
        event.code === 0 ? "Сборка завершена успешно\n" : `Задача завершилась с кодом ${event.code}\n`,
        event.code === 0 ? "success" : "error",
      );
      flushPartial(state.appendConsole);
      break;
    }
    case "shell:output": {
      if (event.projectDir !== state.projectDir) break;
      for (const line of pushConsoleChunk(event.chunk)) {
        state.appendConsole(line, "output");
      }
      scheduleFlush(state.appendConsole);
      break;
    }
    case "shell:exit": {
      if (event.projectDir !== state.projectDir) break;
      useIdeStore.setState({ shellRunning: false });
      state.appendConsole(
        event.code === 0
          ? "Команда завершена\n"
          : `Команда завершилась с кодом ${event.code ?? "—"}\n`,
        event.code === 0 ? "info" : "error",
      );
      flushPartial(state.appendConsole);
      break;
    }
    case "sandbox:output": {
      if (event.projectDir !== state.projectDir) break;
      appendSandboxChunk(event.chunk);
      break;
    }
    case "sandbox:exit": {
      if (event.projectDir !== state.projectDir) break;
      sandboxLine = null;
      useIdeStore.setState({ sandboxRunning: false });
      state.appendConsole(
        event.code === 0
          ? "Программа завершилась\n"
          : event.code === null
            ? "Программа остановлена\n"
            : `Программа завершилась с кодом ${event.code}\n`,
        event.code === 0 ? "success" : event.code === null ? "info" : "error",
      );
      break;
    }
    case "server:output": {
      if (event.projectDir !== state.projectDir) break;
      for (const line of pushConsoleChunk(event.chunk)) {
        state.appendConsole(line, "output");
      }
      scheduleFlush(state.appendConsole);
      break;
    }
    case "server:exit": {
      if (event.projectDir !== state.projectDir) break;
      useIdeStore.setState({ serverRunning: false });
      state.appendConsole(
        event.code === 0
          ? "Сервер остановлен\n"
          : `Сервер завершился с кодом ${event.code ?? "—"}\n`,
        event.code === 0 ? "info" : "error",
      );
      flushPartial(state.appendConsole);
      break;
    }
    case "ai:chunk": {
      useIdeStore.setState((prev) => {
        const messages = [...prev.aiMessages];
        const last = messages[messages.length - 1];
        if (last && last.role === "assistant") {
          messages[messages.length - 1] = { ...last, text: last.text + event.text };
        }
        return { aiMessages: messages };
      });
      break;
    }
    case "ai:done": {
      useIdeStore.setState({ aiStreaming: false });
      break;
    }
    case "ai:error": {
      useIdeStore.setState((prev) => {
        const messages = [...prev.aiMessages];
        const last = messages[messages.length - 1];
        const note = `Ошибка: ${event.message}`;
        if (last && last.role === "assistant") {
          messages[messages.length - 1] = {
            ...last,
            text: last.text === "" ? note : `${last.text}\n\n${note}`,
          };
        } else {
          messages.push({ role: "assistant", text: note });
        }
        return { aiMessages: messages, aiStreaming: false };
      });
      break;
    }
    case "catalog:error": {
      state.showNotice("error", event.message);
      break;
    }
    case "update:state": {
      useIdeStore.setState({ updateState: event.state });
      break;
    }
  }
});

function scheduleFlush(append: (text: string, kind?: "output") => void): void {
  if (consoleTimer !== null) return;
  consoleTimer = window.setTimeout(() => {
    consoleTimer = null;
    flushPartial(append);
  }, 80);
}

function flushPartial(append: (text: string, kind?: "output") => void): void {
  if (consoleBuffer.length === 0) return;
  const rest = consoleBuffer.join("");
  consoleBuffer = [];
  if (rest.trim() !== "") {
    append(rest, "output");
  }
}
