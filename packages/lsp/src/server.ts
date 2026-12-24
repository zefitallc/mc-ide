/**
 * Управление процессом Eclipse JDT LS для одного проекта.
 *
 * Один экземпляр на открытый проект: у каждого проекта своя JVM, свой
 * classpath и своё рабочее дерево Gradle. Инициализация тяжёлая — Loom
 * и ModDevGradle декомпилируют игру (для NeoForge это 6000+ классов,
 * первые минуты), поэтому процесс живёт между переключениями вкладок.
 *
 * События:
 *  - "state"      (JavaServerState)
 *  - "log"        (string)              — stderr и диагностика
 *  - "progress"   (ServerProgress)      — ход Gradle-импорта
 *  - "diagnostics" (uri, Diagnostic[])  — публикуются сервером
 */
import { EventEmitter } from "node:events";
import { spawn, type ChildProcess } from "node:child_process";
import { pathToFileURL } from "node:url";
import { PINNED_JDTLS_VERSION } from "@mc-ide/core";
import {
  buildJdtlsCommand,
  ensureJdtls,
  resolveJdtlsJava,
} from "./install.js";
import { StdioConnection, type RpcId } from "./connection.js";

export type JavaServerState =
  | "stopped"
  | "installing"
  | "starting"
  | "initializing"
  | "importing"
  | "ready"
  | "crashed";

export type ServerProgress = {
  /** Человекочитаемый этап, например "Импорт Gradle-проекта" */
  title: string;
  /** Сообщение от Gradle, может приходить пачками */
  message: string | null;
  /** null означает «неизвестно» — у Gradle нет точного прогресса */
  percent: number | null;
};

export type Diagnostic = {
  severity: "error" | "warning" | "info" | "hint";
  message: string;
  line: number;
  column: number;
  endLine: number | null;
  endColumn: number | null;
  code: string | null;
  source: string | null;
};

export type Position = { line: number; character: number };
export type Range = { start: Position; end: Position };

export type CompletionItem = {
  /**
   * Имя элемента без типа: «STONE», «getBlock».
   *
   * Именно это показывается в списке и вставляется в код, поэтому
   * подпись jdtls вида «STONE : Block» разбирается на части — см.
   * identifierOf. Показывать её как есть нельзя: она рассчитана на
   * чтение человеком, а не на вставку.
   */
  label: string;
  /** Тип элемента: class, method, field, keyword */
  kind: string;
  detail: string | null;
  documentation: string | null;
  sortText: string | null;
  /** Текст, который реально вставится в редактор */
  insertText: string;
  /**
   * По чему фильтровать набор.
   *
   * Равен label: подпись с типом фильтровала бы хуже, а jdtls своего
   * filterText не присылает. Отдельное поле нужно редактору, чтобы
   * отличать текст для показа от текста для вставки.
   */
  filterText: string;
};

export type HoverInfo = {
  /** Markdown-описание символа */
  contents: string;
  range: Range | null;
};

export type StartOptions = {
  projectDir: string;
  /** JDK, которым собирается проект. Это то, что видит пользователь. */
  javaHome: string;
  /** Дополнительные настройки jdtls поверх значений по умолчанию. */
  extraSettings?: Record<string, unknown>;
};

const RESTART_DELAYS_MS = [1000, 3000, 10_000, 30_000];

export class JavaLanguageServer extends EventEmitter {
  #connection: StdioConnection | null = null;
  #process: ChildProcess | null = null;
  #state: JavaServerState = "stopped";
  #stopping = false;
  #restartAttempt = 0;

  /**
   * Обещание, которое открывается в конце start — независимо от того,
   * чем закончилась попытка. Через него запросы ждут готовности сервера.
   */
  #ready: Promise<void> = Promise.resolve();
  #releaseReady: () => void = () => {};
  #options: StartOptions | null = null;
  #openDocuments = new Map<string, string>();
  /** ключ — URI в нижнем регистре, значение — наше написание. */
  #openedUris = new Map<string, string>();
  #diagnostics = new Map<string, Diagnostic[]>();
  #restarts: NodeJS.Timeout[] = [];

  get state(): JavaServerState {
    return this.#state;
  }

  /** Диагностика по файлу, как её последний раз прислал сервер. */
  diagnosticsFor(uri: string): Diagnostic[] {
    return this.#diagnostics.get(uri) ?? [];
  }

  /** Запускает сервер. Повторный вызов, пока старт не завершился, игнорируется. */
  async start(options: StartOptions): Promise<void> {
    if (
      this.#state === "installing" ||
      this.#state === "starting" ||
      this.#state === "initializing" ||
      this.#state === "importing" ||
      this.#state === "ready"
    ) {
      return;
    }
    this.#ready = new Promise<void>((resolve) => {
      this.#releaseReady = resolve;
    });
    this.#options = options;
    this.#stopping = false;

    try {
      this.#setState("installing");
      const java = await resolveJdtlsJava();
      // ensureJdtls сам проверит статус и скачает, только если нужно.
      // Отдельный вызов jdtlsStatus здесь означал бы двойную проверку
      // и скачивание архива по два раза при гонке.
      const home = await ensureJdtls(PINNED_JDTLS_VERSION, (message) => this.#log(message));
      const command = await buildJdtlsCommand(home, java.home);

      this.#setState("starting");
      this.#log(`Запуск: ${command.command} ${command.args.slice(-1).join(" ")}`);

      const child = spawn(command.command, command.args, {
        cwd: command.cwd,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env: {
          ...process.env,
          JAVA_HOME: java.home,
          // Gradle должен использовать ту же JVM, что и сам проект,
          // иначе импорт не совпадёт с тем, чем мод собирается.
          GRADLE_JAVA_HOME: options.javaHome,
        },
      });

      this.#process = child;
      const connection = new StdioConnection(child);
      this.#connection = connection;

      connection.on("stderr", (text: string) => this.#log(text));
      // Без слушателя «error» невалидный JSON от сервера упал бы
      // необработанным исключением и уронил бы весь главный процесс.
      connection.on("error", (error: Error) =>
        this.#log(`Ошибка транспорта: ${error.message}`),
      );
      connection.on("message", (method, params, id) =>
        this.#onMessage(String(method), params, id),
      );
      connection.on("close", (code: number | null) => {
        if (this.#stopping) {
          this.#setState("stopped");
          return;
        }
        this.#log(`Сервер завершился с кодом ${code}`);
        this.#setState("crashed");
        this.#scheduleRestart();
      });

      await this.#initialize(options);
    } catch (error) {
      this.#log(`Ошибка запуска: ${error instanceof Error ? error.message : String(error)}`);
      this.#setState("crashed");
      this.#scheduleRestart();
    } finally {
      // Отпускаем ожидающие запросы в любом случае: при неудаче
      // они должны отклониться с внятной ошибкой, а не висеть вечно.
      this.#releaseReady();
    }
  }

  /**
   * Ждёт окончания инициализации сервера.
   *
   * Нужен потому, что интерфейс становится доступен сразу после
   * открытия проекта, а Gradle-импорт идёт минутами. Первый запрос
   * подсказки прилетает раньше, чем сервер ответил на initialize, и
   * без этой ожидалки jdtls отвечает ошибкой «сервер не инициализирован».
   */
  async whenReady(): Promise<void> {
    await this.#ready;
  }

  async #initialize(options: StartOptions): Promise<void> {
    const connection = this.#requireConnection();
    this.#setState("initializing");

    const rootUri = pathToFileURL(options.projectDir).href;
    await connection.request(
      "initialize",
      {
        processId: process.pid,
        clientInfo: { name: "mc-ide", version: "0.1.0" },
        rootUri,
        workspaceFolders: [{ uri: rootUri, name: options.projectDir }],
        capabilities: {
          // Заявляем только то, что умеем обработать. Иначе сервер
          // пришлёт ответы на запросы, до которых у нас нет обработчиков.
          textDocument: {
            synchronization: { dynamicRegistration: false, didSave: true },
            completion: {
              completionItem: {
                snippetSupport: false,
                documentationFormat: ["markdown", "plaintext"],
              },
            },
            hover: { contentFormat: ["markdown", "plaintext"] },
            // Обязательно объявлять: jdtls регистрирует переход к
            // определению только если клиент умеет его принимать. Без
            // этой строчки сервер отвечает на переход молчащим null —
            // Ctrl+клик не делает ничего, и никакой ошибки не видно.
            definition: { dynamicRegistration: false, linkSupport: false },
            publishDiagnostics: { relatedInformation: false },
          },
          workspace: {
            workspaceFolders: true,
            didChangeConfiguration: { dynamicRegistration: false },
          },
        },
        initializationOptions: {
          settings: {
            java: {
              // Gradle-импорт обязателен: именно он даёт jdtls classpath
              // Minecraft и Fabric API. Без него подсказок по API игры нет.
              import: {
                gradle: {
                  enabled: true,
                  wrapper: { enabled: true },
                  offline: { enabled: false },
                },
                maven: { enabled: false },
              },
              configuration: {
                // Gradle-файлы меняются вместе с проектом — перечитывать.
                updateBuildConfiguration: "automatic",
              },
              jdt: {
                ls: {
                  // Это то, под чем компилируется мод: Java 21 для 1.21.x,
                  // Java 25 для 26.x. Runtime-JVM самого сервера тут ни при чём.
                  java: { home: options.javaHome },
                },
                formatter: { profile: "eclipse" },
                project: { resourceFilters: ["**/.git/**", "**/build/**"] },
              },
              errors: {
                // Пока Gradle импортируется, classpath неполон. Это нормально,
                // иначе весь проект мигает ошибками.
                incompleteClasspath: { severity: "warning" },
                bindings: { severity: "warning" },
              },
              completion: {
                // По умолчанию jdtls отдаёт 50 предложений на запрос
                // (java.completion.maxResults). Для Minecraft этого мало:
                // у Blocks больше тысячи полей, и при запросе сразу
                // после «Blocks.» пользователь видит только ACACIA_* —
                // то есть самые бесполезные. Дальше список всё равно
                // фильтруется в редакторе по напечатанному префиксу,
                // поэтому увеличение лимита не мешает.
                maxResults: 1000,
              },
              progressReports: { enabled: true },
              ...options.extraSettings,
            },
          },
          bundles: [],
        },
      },
      180_000,
    );

    connection.notify("initialized", {});
    // jdtls читает настройки не из initializationOptions при запуске,
    // а из отдельного уведомления — без него часть параметров игнорируется.
    connection.notify("workspace/didChangeConfiguration", {
      settings: {
        java: { import: { gradle: { enabled: true } } },
      },
    });

    this.#setState("importing");
  }

  /**
   * URI в том написании, в котором клиент открывал документ.
   *
   * Сервер отвечает своими URI: путь в них приходит в нижнем регистре и
   * с неэкранированными не-ASCII символами. Сравнивать такое с нашим
   * нельзя — редактор искал бы файл по ключу и не нашёл, то есть молча
   * показал бы код без единой волнистой линии. Поэтому ответ переводится
   * в наше написание, а для файла, которого не было среди открытых,
   * остаётся хотя бы канонический вид.
   */
  #canonicalUri(uri: string): string {
    const known = this.#openedUris.get(uri.toLowerCase());
    if (known) return known;
    try {
      return uriForPath(uriToPath(uri));
    } catch {
      return uri;
    }
  }

  /** Сообщает серверу, что Gradle-импорт закончился. */
  notifyReady(): void {
    this.#setState("ready");
  }

  async openDocument(uri: string, languageId: string, text: string): Promise<void> {
    this.#openDocuments.set(uri, text);
    this.#openedUris.set(uri.toLowerCase(), uri);
    if (!this.#isRunning()) {
      return;
    }
    this.#connection!.notify("textDocument/didOpen", {
      textDocument: { uri, languageId, version: 1, text },
    });
  }

  async changeDocument(uri: string, version: number, text: string): Promise<void> {
    this.#openDocuments.set(uri, text);
    if (!this.#isRunning()) {
      return;
    }
    this.#connection!.notify("textDocument/didChange", {
      textDocument: { uri, version },
      // Полный текст вместо инкрементальной правки: файлы мода небольшие,
      // а синхронизация инкрементов добавила бы состояние, которое
      // приходилось бы отслеживать при каждом сохранении.
      contentChanges: [{ text }],
    });
  }

  /**
   * Сообщает серверу, что файл сохранён на диск.
   *
   * Отдельно от didChange: правка в памяти и запись на диск — разные
   * события для сервера. Без этого он не сверяет файл с диском и не
   * знает, что в редакторе появились ошибки, уже записанные на диск.
   */
  saveDocument(uri: string, text?: string): void {
    if (!this.#isRunning()) {
      return;
    }
    if (text !== undefined) {
      this.#openDocuments.set(uri, text);
    }
    this.#connection!.notify("textDocument/didSave", {
      textDocument: { uri },
      ...(text === undefined ? {} : { text }),
    });
  }

  async closeDocument(uri: string): Promise<void> {
    this.#openDocuments.delete(uri);
    this.#openedUris.delete(uri.toLowerCase());
    if (!this.#isRunning()) {
      return;
    }
    this.#connection!.notify("textDocument/didClose", { textDocument: { uri } });
  }

  async completion(uri: string, position: Position): Promise<CompletionItem[]> {
    await this.whenReady();
    const connection = this.#requireConnection();
    const result = await connection.request<{
      isIncomplete: boolean;
      items: unknown[];
    }>("textDocument/completion", {
      textDocument: { uri },
      position,
      context: { triggerKind: 1 },
    });
    return (result.items ?? []).flatMap(parseCompletionItem);
  }

  async hover(uri: string, position: Position): Promise<HoverInfo | null> {
    await this.whenReady();
    const connection = this.#requireConnection();
    const result = await connection.request<{
      contents?: { kind: string; value: string } | unknown;
      range?: Range;
    } | null>("textDocument/hover", { textDocument: { uri }, position });
    if (!result) {
      return null;
    }
    return {
      contents: flattenHoverContents(result.contents),
      range: result.range ?? null,
    };
  }

  /**
   * Переход к определению символа.
   *
   * Возвращаем позицию, а не только файл: без неё редактор открыл бы
   * нужный класс с начала, и пользователь продолжил бы искать глазами.
   */
  async definition(
    uri: string,
    position: Position,
  ): Promise<{ uri: string; line: number; column: number } | null> {
    await this.whenReady();
    const connection = this.#requireConnection();
    // Формы ответа у протокола две, и выбирает их клиент:
    // при linkSupport: false сервер шлёт Location с полями uri и range,
    // при true — LocationLink с targetUri. Разбирать надо обе: читая
    // только вторую, мы получали ответ и теряли его, а пользователь
    // видел «переход не работает» без единой ошибки.
    type Target = {
      targetUri?: string;
      targetRange?: Range;
      targetSelectionRange?: Range;
      uri?: string;
      range?: Range;
    };
    const result = await connection.request<Target | Target[] | null>(
      "textDocument/definition",
      { textDocument: { uri }, position },
    );
    if (!result) {
      return null;
    }
    // Массив — обычный ответ: несколько мест одного символа. Нам нужно
    // первое, остальное пользователю не предложить нечем.
    const first = Array.isArray(result) ? result[0] : result;
    const targetUri = first?.targetUri ?? first?.uri;
    if (!targetUri) {
      return null;
    }
    // Приоритет у выделения: оно уже на имени символа, а общий диапазон
    // может начинаться с целой строки.
    const range = first?.targetSelectionRange ?? first?.targetRange ?? first?.range;
    return {
      uri: this.#canonicalUri(targetUri),
      line: range?.start.line ?? 0,
      column: range?.start.character ?? 0,
    };
  }

  async references(uri: string, position: Position): Promise<{ uri: string; line: number }[]> {
    await this.whenReady();
    const connection = this.#requireConnection();
    const result = await connection.request<
      { location: { uri: string; range: Range } }[] | null
    >("textDocument/references", {
      textDocument: { uri },
      position,
      context: { includeDeclaration: true },
    });
    return (result ?? []).map((item) => ({
      uri: item.location.uri,
      line: item.location.range.start.line,
    }));
  }

  /** Останавливает сервер. Автоматический перезапуск не срабатывает. */
  async stop(): Promise<void> {
    this.#stopping = true;
    for (const timer of this.#restarts) {
      clearTimeout(timer);
    }
    this.#restarts = [];

    const connection = this.#connection;
    if (connection && !connection.isClosed) {
      try {
        await connection.request("shutdown", null, 5000);
        connection.notify("exit");
      } catch {
        // Сервер мог не ответить — добиваем процесс ниже
      }
      connection.dispose();
    }
    await this.#waitForExit();
    this.#process = null;
    this.#connection = null;
    this.#setState("stopped");
  }

  /**
   * Ждёт, пока сервер сам завершится, и только потом добивает его.
   *
   * После "exit" jdtls ещё дописывает на диск состояние рабочей области
   * — именно на этом строится кэш разбора проекта. Убитый сразу после
   * "exit" процесс не успевает этого сделать, и при следующем открытии
   * сервер пишет «workspace exited with unsaved changes» и разбирает
   * проект заново. Поэтому ждём, но с пределом: зависший сервер тоже
   * не должен держать закрытие проекта.
   */
  async #waitForExit(): Promise<void> {
    const child = this.#process;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        // Не дождались: снимаем слушатель, иначе утечка, и убиваем.
        child.off("exit", done);
        child.kill();
        resolve();
      }, EXIT_GRACE_MS);
      child.once("exit", done);
    });
  }

  #onMessage(method: string, params: unknown, id: RpcId | null): void {
    switch (method) {
      case "textDocument/publishDiagnostics": {
        const payload = params as {
          uri: string;
          diagnostics: unknown[];
        };
        const parsed = payload.diagnostics.flatMap(parseDiagnostic);
        const uri = this.#canonicalUri(payload.uri);
        this.#diagnostics.set(uri, parsed);
        this.emit("diagnostics", uri, parsed);
        return;
      }

      case "language/status": {
        // {"type":"Started","message":"Ready"}
        const payload = params as { type?: string; message?: string };
        if (payload.type === "Started") {
          this.#log(`Gradle-импорт завершён: ${payload.message ?? ""}`);
          this.notifyReady();
        } else {
          this.#log(payload.message ?? payload.type ?? "");
        }
        return;
      }

      case "$/progress": {
        this.emit("progress", parseProgress(params));
        return;
      }

      case "window/logMessage":
      case "window/showMessage": {
        const payload = params as { type?: number; message?: string };
        if (payload.message) {
          this.#log(payload.message);
        }
        return;
      }

      case "client/registerCapability":
      case "client/unregisterCapability":
        // Регистрацию возможностей не поддерживаем, но и отказать нельзя:
        // иначе сервер будет повторять запрос.
        if (id !== null) {
          this.#connection?.respond(id, null);
        }
        return;

      default:
        if (id !== null) {
          // Метод -32601 = MethodNotFound. Отвечаем явно, чтобы сервер
          // не ждал ответа и не тормозил.
          this.#connection?.respondError(
            id,
            -32601,
            `mc-ide не реализует метод ${method}`,
          );
        }
    }
  }

  #scheduleRestart(): void {
    const options = this.#options;
    if (this.#stopping || !options) {
      return;
    }
    const delay = RESTART_DELAYS_MS[Math.min(this.#restartAttempt, RESTART_DELAYS_MS.length - 1)]!;
    this.#restartAttempt++;
    this.#log(`Перезапуск через ${delay / 1000} с (попытка ${this.#restartAttempt})`);

    const timer = setTimeout(() => {
      void this.start(options);
    }, delay);
    this.#restarts.push(timer);
  }

  #setState(state: JavaServerState): void {
    if (this.#state === state) {
      return;
    }
    this.#state = state;
    this.emit("state", state);
  }

  #log(message: string): void {
    for (const line of message.split(/\r?\n/)) {
      if (line.trim() !== "") {
        this.emit("log", line);
      }
    }
  }

  #requireConnection(): StdioConnection {
    if (!this.#connection || this.#connection.isClosed) {
      throw new Error("Языковой сервер не запущен");
    }
    return this.#connection;
  }

  /** Готов ли сервер принимать уведомления. */
  #isRunning(): boolean {
    return this.#connection !== null && !this.#connection.isClosed;
  }
}

/**
 * Сколько ждём самостоятельного выхода jdtls после "exit", прежде чем
 * убить процесс. Запас нужен на запись состояния рабочей области:
 * пяти секунд хватает с большим запасом, а ожидание дольше уже
 * выглядит как зависание.
 */
const EXIT_GRACE_MS = 5000;

const COMPLETION_KINDS: Record<number, string> = {
  1: "text",
  2: "method",
  3: "function",
  4: "constructor",
  5: "field",
  6: "variable",
  7: "class",
  8: "interface",
  9: "module",
  10: "property",
  11: "unit",
  12: "value",
  13: "enum",
  14: "keyword",
  15: "snippet",
  16: "color",
  17: "file",
  18: "reference",
  19: "folder",
  20: "enumMember",
  21: "constant",
  22: "struct",
  23: "event",
  24: "operator",
  25: "typeParameter",
};

/**
 * Имя, пригодное для вставки, из подписи jdtls.
 *
 * Сервер подписывает член класса как «ИМЯ : Тип» — например
 * «STONE : Block», а метод ещё и с параметрами: «getBlock(int) : Block».
 * Это подпись для человека, а не текст для редактора: вставить её
 * как есть нельзя, посреди выражения появится «STONE : Block».
 *
 * Отрезаем всё от первого « : », а у метода — ещё и список параметров.
 * Обе границы безопасны: в Java-имени не бывает ни двоеточия с
 * пробелом, ни открытой скобки.
 */
function identifierOf(display: string): string {
  const withoutType = display.split(" : ")[0] ?? display;
  const paren = withoutType.indexOf("(");
  return (paren >= 0 ? withoutType.slice(0, paren) : withoutType).trim();
}

function parseCompletionItem(raw: unknown): CompletionItem[] {
  if (typeof raw !== "object" || raw === null) return [];
  const item = raw as Record<string, unknown>;
  const display = String(item.label ?? "");
  if (display === "") return [];
  const name = identifierOf(display);
  if (name === "") return [];

  // Явный текст вставки важнее выведенного из подписи: jdtls присылает
  // его, когда предлагает шаблон аргументов или замену участка.
  const edit = item.textEdit as { newText?: string } | undefined;
  const explicit =
    typeof edit === "object" && edit !== null ? edit.newText : item.insertText;
  const insertText =
    typeof explicit === "string" && explicit !== "" ? explicit : name;

  return [
    {
      label: name,
      kind: COMPLETION_KINDS[Number(item.kind)] ?? "text",
      detail: typeof item.detail === "string" ? item.detail : null,
      documentation: flattenDocumentation(item.documentation),
      sortText: typeof item.sortText === "string" ? item.sortText : null,
      insertText,
      filterText: name,
    },
  ];
}

function parseDiagnostic(raw: unknown): Diagnostic[] {
  if (typeof raw !== "object" || raw === null) return [];
  const item = raw as Record<string, unknown>;
  const range = (item.range ?? {}) as Partial<Range>;
  const start = range.start ?? { line: 0, character: 0 };
  const end = range.end ?? null;
  const severities = ["error", "warning", "info", "hint"] as const;
  const severity = severities[Number(item.severity) - 1] ?? "error";
  return [
    {
      severity,
      message: String(item.message ?? ""),
      // Протокол нумерует строки с нуля, редактор — с единицы.
      line: (start.line ?? 0) + 1,
      column: (start.character ?? 0) + 1,
      endLine: end ? end.line + 1 : null,
      endColumn: end ? end.character + 1 : null,
      code:
        typeof item.code === "string"
          ? item.code
          : typeof item.code === "number"
            ? String(item.code)
            : null,
      source: typeof item.source === "string" ? item.source : null,
    },
  ];
}

function parseProgress(raw: unknown): ServerProgress | null {
  if (typeof raw !== "object" || raw === null) return null;
  const payload = raw as { value?: { title?: string; message?: string; percentage?: number } };
  const value = payload.value;
  if (!value) return null;
  return {
    title: value.title ?? "Работа",
    message: value.message ?? null,
    percent: typeof value.percentage === "number" ? value.percentage : null,
  };
}

function flattenDocumentation(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  if (typeof raw !== "object" || raw === null) return null;
  const value = (raw as { value?: unknown }).value;
  return typeof value === "string" ? value : null;
}

function flattenHoverContents(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    return raw.map(flattenHoverContents).filter(Boolean).join("\n\n");
  }
  if (typeof raw === "object") {
    const item = raw as { value?: unknown };
    if (typeof item.value === "string") return item.value;
  }
  return "";
}

/** Абсолютный путь к каталогу проекта из URI — для UI. */
export function uriToPath(uri: string): string {
  return decodeURIComponent(new URL(uri).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
}

/** Диагностика для файла по пути, без ручного перевода пути в URI. */
export function uriForPath(path: string): string {
  return pathToFileURL(path).href;
}
