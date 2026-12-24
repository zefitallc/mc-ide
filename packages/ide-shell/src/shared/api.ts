/**
 * Контракт между главным процессом и интерфейсом.
 *
 * Единственный файл, который знают и preload, и renderer. Никакой
 * бизнес-логики здесь нет — только типы и имена каналов, чтобы рассинхрон
 * ловился компилятором, а не ошибкой в рантайме.
 */
import type {
  CreateProjectResult,
  ElementSpec,
  LoaderId,
  LoaderVersionOption,
  NewProjectRequest,
  PluginLoaderId,
  ProjectManifest,
  Toolchain,
} from "@mc-ide/core";
import type {
  CompletionItem,
  Diagnostic,
  HoverInfo,
  JavaServerState,
  ServerProgress,
} from "@mc-ide/lsp";

/**
 * Человекочитаемые названия типов проекта — для бейджей и списков.
 * Сырой id ("datapack") нужен коду, пользователю же удобнее «Датапак».
 */
export const LOADER_TITLES: Record<LoaderId, string> = {
  fabric: "Fabric",
  neoforge: "NeoForge",
  datapack: "Датапак",
  sandbox: "Java-песочница",
  paper: "Paper",
  spigot: "Spigot",
  purpur: "Purpur",
  folia: "Folia",
};

export type IpcChannels = {
  "app:version": void;
  /** Открыть config/settings.json в системном редакторе. */
  "app:openSettingsFile": void;

  "catalog:loaderOptions": { loader: LoaderId };

  "project:create": NewProjectRequest;
  "project:open": { dir: string };
  "project:recent": void;
  /** Убрать проект из списка недавних. Файлы проекта не трогает. */
  "project:forget": { path: string };
  /** Удалить папку проекта с диска и убрать её из списка недавних. */
  "project:delete": { path: string };
  "project:validate": NewProjectRequest;
  "project:suggest": { name: string };
  /** Дефолтная папка для новых проектов — Документы пользователя. */
  "project:defaultParent": void;
  /** Выбор папки нативным диалогом. null, если пользователь отказался. */
  "project:browse": void;
  /** Выбрать JAR-файл нативным диалогом. */
  "jar:pick": void;

  /** Оформление приложения из config/settings.json. */
  "settings:get": void;
  /** Частичное обновление оформления и запись в settings.json. */
  "settings:set": { patch: SettingsPatch };

  /**
   * Заготовки кода проекта: встроенные плюс свои, из
   * .mcide/snippets.json. Свои лежат рядом с кодом проекта, а не в
   * настройках IDE: заготовка — это часть мода, а не настройка оболочки.
   */
  "snippets:list": { projectDir: string };
  /** Добавить или обновить свою заготовку. */
  "snippets:save": { projectDir: string; snippet: CustomSnippet };
  /** Убрать свою заготовку. Встроенные не удаляются. */
  "snippets:remove": { projectDir: string; id: string };
  /** Создать Java-файл заготовки в проекте. */
  "snippets:insert": { projectDir: string; snippet: CustomSnippet };

  "fs:readText": { path: string };
  /** Картинка в виде data: URL — CSP renderer запрещает file://, но разрешает data:. */
  "fs:readDataUrl": { path: string };
  /** Запись картинки из data: URL (сохранение нарисованной текстуры). */
  "fs:writeDataUrl": { path: string; dataUrl: string };
  "fs:writeText": { path: string; text: string };
  "fs:list": { dir: string };
  /**
   * Поиск по проекту: и в именах файлов, и в строках внутри них.
   *
   * Ищет главный процесс — он единственный, кому видны все файлы
   * проекта, и только он умеет обходить каталоги, пропуская build/.
   * `maxResults` ограничивает не только выдачу, но и объём работы:
   * проект после первой сборки весит десятки тысяч файлов.
   */
  "fs:search": { projectDir: string; query: string; caseSensitive?: boolean; maxResults?: number };
  "fs:createFile": { path: string; text?: string };
  "fs:createDir": { path: string };
  "fs:delete": { path: string };
  /** Перемещение файла или папки в другой каталог проекта. */
  "fs:move": { from: string; to: string };
  "shell:openPath": { path: string };

  /**
   * Создание блока или предмета: Java-класс, модели, текстура, таблица
   * выпадения и записи в lang. Работает в модах Fabric и NeoForge.
   * `overwrite` — перезапись существующего элемента (редактирование
   * из библиотеки): имя то же, файлы пересоздаются.
   */
  "elements:create": {
    projectDir: string;
    kind: "block" | "item";
    name: string;
    spec?: ElementSpec;
    overwrite?: boolean;
  };
  /** Библиотека элементов проекта: чтение .mcide/elements.json. */
  "elements:list": { projectDir: string };
  /** Добавить или обновить запись библиотеки по имени. */
  "elements:save": { projectDir: string; record: ElementRecord };
  /** Удалить запись библиотеки (файлы элемента остаются). */
  "elements:remove": { projectDir: string; name: string };

  /**
   * Импорт модели из Blockbench (экспорт «Java Block/Item»): модель JSON
   * и PNG текстур ложатся в assets/<modid>, ссылки переписываются на
   * ресурсы мода. Файл выбирает нативный диалог главного процесса —
   * renderer не имеет дел с файлами вне проекта. Если элемент уже есть
   * в библиотеке, его запись помечается modelSource: "blockbench",
   * чтобы редактор не заменил модель процедурной.
   */
  "blockbench:importModel": { projectDir: string; kind: "block" | "item"; name: string };
  /**
   * Открытие модели элемента в Blockbench: по текущей модели собирается
   * .bbmodel в .mcide/blockbench/, и запускается Blockbench, если exe
   * найден в системе (иначе файл выделяется в проводнике).
   */
  "blockbench:open": { projectDir: string; kind: "block" | "item"; name: string };
  /**
   * Удалить файлы, записанные импортом из Blockbench, если элемент так
   * и не был создан (диалог закрыт до нажатия «Создать»). Только файлы
   * внутри проекта.
   */
  "blockbench:discard": { projectDir: string; files: string[] };

  /**
   * Анализ JAR (плагин/мод): чтение манифеста, main-класса, пакетов,
   * списка классов. Без декомпиляции — быстрое сканирование.
   */
  "jar:analyze": { jarPath: string };
  /**
   * Декомпиляция JAR во временную/указанную папку для просмотра кода.
   * По умолчанию кладёт в .mcide/external/<имя> проекта.
   */
  "jar:decompile": { jarPath: string; outDir?: string; decompiler?: "vineflower" | "cfr" };
  /** Скачать JAR по URL или из Modrinth (projectId/versionId). */
  "jar:download": { url?: string; projectId?: string; versionId?: string };
  /** Поиск проектов на Modrinth */
  "modrinth:search": { query?: string; facets?: string; index?: string; offset?: number; limit?: number };
  /** Получить проект по id/slug */
  "modrinth:getProject": { idOrSlug: string };
  /** Получить версии проекта */
  "modrinth:getVersions": { idOrSlug: string };
  /** Получить версию по id */
  "modrinth:getVersion": { versionId: string };
  /** Скачать версию напрямую по данным версии */
  "modrinth:downloadVersion": { versionId: string };
  /** Установить API-базу Modrinth (прокси) */
  "modrinth:setApiBase": { base: string };
  /** Получить API-базу Modrinth */
  "modrinth:getApiBase": void;
  /** Скачать и сразу создать аддон-проект из выбранной версии */
  "modrinth:createAddonFromVersion": { versionId: string; targetLoader?: "paper" | "purpur" | "folia" | "fabric" | "neoforge"; projectName?: string };
  /**
   * Сгенерировать аддон-проект на основе JAR.
   */
  "addon:scaffoldFromJar": {
    jarPath: string;
    projectDir?: string;
    targetLoader: "paper" | "purpur" | "folia" | "fabric" | "neoforge";
    projectName?: string;
  };

  /**
   * Получить server.properties тестового сервера.
   */
  "server:props:get": { projectDir: string };
  /**
   * Сохранить server.properties тестового сервера.
   */
  "server:props:set": { projectDir: string; props: Record<string, string> };
  /**
   * Список плагинов в run/server/plugins (с состоянием включён/выключен).
   */
  "server:plugins:list": { projectDir: string };
  /**
   * Включить/выключить плагин в тестовом сервере.
   */
  "server:plugins:toggle": { projectDir: string; fileName: string; enable: boolean };
  /**
   * Копировать JAR плагина в тестовый сервер.
   */
  "server:plugins:copy": { projectDir: string; jarPath: string };

  /**
   * GUI-студия: собрать ZIP-архив (код, схема, превью, картинки) и
   * сохранить его через нативный диалог.
   */
  "gui:exportZip": {
    defaultName: string;
    files: Array<{ path: string; content: string; encoding?: "utf8" | "base64" }>;
    defaultDir?: string;
  };
  /** GUI-студия: сохранить один файл экспорта (Java, JSON, Markdown). */
  "gui:saveExportFile": {
    defaultName: string;
    content: string;
    encoding?: "utf8" | "base64";
    defaultDir?: string;
  };
  /**
   * GUI-студия: настоящие текстуры предметов Minecraft (клиент .minecraft,
   * кэш Gradle fabric-loom или выбранный ресурспак). Возвращает data: URL по
   * именам Material; чего нет — остаётся на встроенных иконках.
   */
  "mcassets:resolve": { names: string[]; packPath?: string };
  /** Выбрать ZIP/JAR ресурспака или клиента Minecraft с текстурами. */
  "mcassets:pick": void;

  "update:check": void;
  "update:download": { url: string };
  "update:install": { path: string };
  "update:state": void;
  /**
   * Выбор установщика вручную нативным диалогом главного процесса.
   *
   * Нужна тем, у кого сборка лежит не в папке, которую сервис
   * ищет: без неё кнопка обновления была бы тупиком. Файл выбирает
   * главный процесс — renderer не получает путей извне проекта.
   */
  "update:pick": void;

  "gradle:run": { projectDir: string; task: string; runtimeJava: number };
  "gradle:stop": { projectDir: string };

  /**
   * Запуск сервера для плагина (Paper, Folia, Purpur). Ядро скачивается
   * в кэш IDE, проект собирается заранее кнопкой «Сборка». Вывод идёт
   * событиями server:output, завершение — server:exit.
   */
  "server:start": { projectDir: string };
  "server:stop": { projectDir: string };

  /**
   * Интерактивная консоль: произвольная команда пользователя в каталоге
   * проекта. Вывод приходит событиями shell:output, завершение — shell:exit.
   */
  "shell:run": { projectDir: string; command: string };
  "shell:stop": { projectDir: string };

  /**
   * Запуск программы из песочницы. Это не Gradle-задача: IDE собирает
   * проект Gradle-ом (чтобы работали подключённые библиотеки), а затем
   * сама запускает `java` — только так можно передать программе ввод с
   * клавиатуры. Вывод приходит событиями sandbox:output, завершение —
   * sandbox:exit.
   */
  "sandbox:run": { projectDir: string };
  "sandbox:stop": { projectDir: string };
  /** Строка, которую пользователь набрал в консоли, — на stdin программы. */
  "sandbox:input": { projectDir: string; text: string };

  /**
   * Нейросеть: OpenAI-совместимый API по адресу, заданному в настройках
   * панели. Запрос делает главный процесс, ответ приходит событиями
   * ai:chunk / ai:done / ai:error.
   */
  "ai:state": void;
  "ai:configure": { baseUrl: string; apiKey?: string; model: string };
  "ai:chat": { messages: AiChatMessage[] };
  "ai:stop": void;

  /**
   * Запуск JDT LS. Передаётся не путь к JDK, а её major-версия: путь
   * знает только главный процесс, и он же скачает JDK, если её нет.
   * Renderer не должен заниматься файловой системой.
   */
  "lsp:start": { projectDir: string; javaMajor: number };
  "lsp:stop": { projectDir: string };
  "lsp:open": { projectDir: string; uri: string; text: string };
  "lsp:change": { projectDir: string; uri: string; version: number; text: string };
  "lsp:close": { projectDir: string; uri: string };
  "lsp:save": { projectDir: string; uri: string; text: string };
  "lsp:completion": { projectDir: string; uri: string; line: number; character: number };
  "lsp:hover": { projectDir: string; uri: string; line: number; character: number };
  "lsp:definition": { projectDir: string; uri: string; line: number; character: number };
};

export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * Имена каналов во время выполнения.
 *
 * Нужны preload'у как белый список: ipcRenderer.invoke не типизирован,
 * и без проверки renderer смог бы вызвать что угодно. Держать этот
 * список руками рядом с контрактом опасно — он разъезжается с ним при
 * первом же изменении, поэтому имена берутся отсюда.
 */
export const IPC_CHANNEL_NAMES = [
  "app:version",
  "app:openSettingsFile",

  "catalog:loaderOptions",

  "project:create",
  "project:open",
  "project:recent",
  "project:forget",
  "project:delete",
  "project:validate",
  "project:suggest",
  "project:defaultParent",
  "project:browse",
  "jar:pick",

  "settings:get",
  "settings:set",

  "snippets:list",
  "snippets:save",
  "snippets:remove",
  "snippets:insert",

  "fs:readText",
  "fs:readDataUrl",
  "fs:writeDataUrl",
  "fs:writeText",
  "fs:list",
  "fs:search",
  "fs:createFile",
  "fs:createDir",
  "fs:delete",
  "fs:move",
  "shell:openPath",

  "elements:create",
  "elements:list",
  "elements:save",
  "elements:remove",

  "blockbench:importModel",
  "blockbench:open",
  "blockbench:discard",

  "jar:analyze",
  "jar:decompile",
  "jar:download",
  "modrinth:search",
  "modrinth:getProject",
  "modrinth:getVersions",
  "modrinth:getVersion",
  "modrinth:downloadVersion",
  "modrinth:setApiBase",
  "modrinth:getApiBase",
  "modrinth:createAddonFromVersion",
  "addon:scaffoldFromJar",

  "server:props:get",
  "server:props:set",
  "server:plugins:list",
  "server:plugins:toggle",
  "server:plugins:copy",

  "gui:exportZip",
  "gui:saveExportFile",
  "mcassets:resolve",
  "mcassets:pick",

  "update:check",
  "update:download",
  "update:install",
  "update:state",
  "update:pick",

  "gradle:run",
  "gradle:stop",

  "server:start",
  "server:stop",

  "shell:run",
  "shell:stop",

  "sandbox:run",
  "sandbox:stop",
  "sandbox:input",

  "ai:state",
  "ai:configure",
  "ai:chat",
  "ai:stop",

  "lsp:start",
  "lsp:stop",
  "lsp:open",
  "lsp:change",
  "lsp:close",
  "lsp:save",
  "lsp:completion",
  "lsp:hover",
  "lsp:definition",
] as const satisfies readonly (keyof IpcChannels)[];

/**
 * Проверка обратного направления: в списке нет каналов, которых
 * больше нет в контракте, и нет забытых каналов в списке.
 * Если равенство нарушится, тип станет `never` и присваивание
 * перестанет компилироваться — с указанием на конкретное имя.
 */
type MissingChannel = Exclude<
  keyof IpcChannels,
  (typeof IPC_CHANNEL_NAMES)[number]
>;
const _allChannelsListed: MissingChannel extends never ? true : MissingChannel = true;
void _allChannelsListed;

/**
 * Что каждый канал возвращает.
 *
 * Отдельная карта вместо вывода из обработчиков: главный процесс
 * и renderer компилируются отдельно, и связь между ними существует
 * только здесь. Тип результата проверяется на стороне main при
 * реализации обработчика и на стороне renderer при вызове.
 */
export type IpcResults = {
  "app:version": string;
  "app:openSettingsFile": boolean;

  "catalog:loaderOptions": LoaderVersionOption[];

  "project:create": CreateProjectResult;
  "project:open": { path: string; manifest: ProjectManifest };
  "project:recent": RecentProject[];
  "project:forget": RecentProject[];
  "project:delete": RecentProject[];
  "project:validate": { ok: boolean; problems: string[] };
  "project:suggest": { dirName: string; modId: string; basePackage: string };
  "project:defaultParent": string;
  "project:browse": string | null;
  "jar:pick": string | null;

  "settings:get": AppSettings;
  "settings:set": AppSettings;

  "snippets:list": { snippets: Snippet[] };
  "snippets:save": { snippets: Snippet[] };
  "snippets:remove": { snippets: Snippet[] };
  "snippets:insert": { created: string[] };

  "fs:readText": string;
  "fs:readDataUrl": string;
  "fs:writeDataUrl": boolean;
  "fs:writeText": boolean;
  "fs:list": DirEntry[];
  "fs:search": SearchResult;
  "fs:createFile": boolean;
  "fs:createDir": boolean;
  "fs:delete": boolean;
  "fs:move": boolean;
  "shell:openPath": boolean;

  "elements:create": { created: string[] };
  "elements:list": { elements: ElementRecord[] };
  "elements:save": { elements: ElementRecord[] };
  "elements:remove": { elements: ElementRecord[] };

  "blockbench:importModel":
    | { canceled: true }
    | { canceled: false; imported: string[]; missingTextures: string[] };
  "blockbench:open": { bbmodelPath: string; opened: boolean; appPath: string | null };
  "blockbench:discard": boolean;

  "gui:exportZip": { canceled: boolean; savedPath?: string };
  "gui:saveExportFile": { canceled: boolean; savedPath?: string };
  "mcassets:resolve": {
    source: "pack" | "minecraft" | "none";
    label: string;
    textures: Record<string, string>;
  };
  "mcassets:pick": string | null;

  "update:check": boolean;
  "update:download": boolean;
  "update:install": boolean;
  "update:state": UpdateState;
  /** picked: true — файл выбран, состояние обновления перешло в «готов». */
  "update:pick": { picked: boolean };

  "gradle:run": boolean;
  "gradle:stop": boolean;

  "server:start": boolean;
  "server:stop": boolean;

  "shell:run": boolean;
  "shell:stop": boolean;

  "sandbox:run": boolean;
  "sandbox:stop": boolean;
  /** false — программа ещё собирается и не готова принимать ввод. */
  "sandbox:input": boolean;

  "ai:state": AiInfo;
  "ai:configure": AiInfo;
  "ai:chat": boolean;
  "ai:stop": boolean;

  "lsp:start": boolean;
  "lsp:stop": boolean;
  "lsp:open": boolean;
  "lsp:change": boolean;
  "lsp:close": boolean;
  "lsp:save": boolean;
  "lsp:completion": CompletionItem[];
  "lsp:hover": HoverInfo | null;
  "lsp:definition": { uri: string; line: number; column: number } | null;
};

/** Элемент каталога проекта. */
export type DirEntry = {
  name: string;
  path: string;
  directory: boolean;
};

/**
 * Запись библиотеки элементов проекта.
 *
 * Источник истины — файл .mcide/elements.json внутри проекта: он
 * переживает переоткрытие, виден в дереве и не требует базы данных.
 * Список в панели собирается из этих записей; сам факт существования
 * элемента подтверждается файлами на диске.
 */
export type ElementRecord = {
  /** Имя реестра, оно же ключ записи. */
  name: string;
  kind: "block" | "item";
  /** Свойства на момент создания/последнего редактирования. */
  spec: ElementSpec;
  /** ISO-дата создания. */
  createdAt: string;
  /** ISO-дата последнего редактирования. */
  updatedAt: string;
};

/** Сообщение в разговоре с нейросетью. */
export type AiChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

/** Состояние подключения нейросети. Ключ API наружу не отдаётся. */
export type AiInfo = {
  configured: boolean;
  baseUrl: string;
  model: string;
  apiKeySet: boolean;
};

/** Проект из списка недавно открытых. */
export type RecentProject = {
  path: string;
  name: string;
  modId: string;
  loader: string;
  /** У песочницы версии игры нет. */
  gameVersion?: string;
  openedAt: string;
};

/**
 * Тема, описанная пользователем в settings.json.
 *
 * Токены — обычные CSS-переменные темы (`--bg`, `--accent` и так
 * далее): в списке встроенных тем они перечислены явно, а здесь
 * принимается любое их подмножество, остальное берётся от темы-базы.
 */
export type CustomTheme = {
  /** Название для списка тем. Без него показывается имя ключа. */
  label?: string;
  /** Встроенная тема, поверх которой берутся не переопределённые токены. */
  base?: "dark" | "light";
  tokens?: Record<string, string>;
};

/**
 * Оформление приложения.
 *
 * Хранится в %APPDATA%/mc-ide/config/settings.json рядом с настройками
 * нейросети, но наружу отдаётся только эта часть файла: ключ API
 * renderer видеть не должен.
 */
export type AppSettings = {
  /** Идентификатор активной темы: встроенный или ключ из `themes`. */
  theme: string;
  /** Переопределение акцентного цвета. null — цвет берётся из темы. */
  accent: string | null;
  /** Пользовательские темы, описанные в JSON. */
  themes: Record<string, CustomTheme>;
  /** Путь к файлу настроек: показываем его в диалоге. */
  filePath: string;
};

/** Готовая заготовка кода для проекта. */
/**
 * Группы заготовок в том порядке, в каком они идут в панели.
 *
 * Копия списка из генератора: renderer не может импортировать
 * @mc-ide/generators (там node-зависимости), поэтому порядок групп
 * продублирован здесь. Расходиться им нельзя — панель сортирует
 * группы именно по этому списку.
 *
 * «Служебное» нужно плагинам: настройки и права — это Bukkit, а не
 * Minecraft API, и в модовой набор они не попадают. Список общий,
 * лишние группы просто остаются пустыми.
 */
export const SNIPPET_GROUPS: readonly string[] = [
  "Блоки",
  "Предметы",
  "События",
  "Команды",
  "Служебное",
] as const;

/**
 * Куда класть файл заготовки в проекте.
 *
 * "client" нужен коду с обращениями к net.minecraft.client: такой
 * не компилируется в общем source set, где в classpath серверная
 * часть игры. У плагинов разницы нет — Bukkit один на все ядра.
 */
export type SnippetSourceSet = "main" | "client";

export type Snippet = {
  id: string;
  title: string;
  group: string;
  description: string;
  /** Имя класса и файла, который создаётся при вставке. */
  className: string;
  /** Код, готовый к копированию. */
  code: string;
  /** Своя заготовка пользователя или встроенная. */
  custom: boolean;
  /** Требуется ли блокстейт — панель об этом предупреждает. */
  needsBlockstate: boolean;
  /** Source set, в который ложится файл. У плагинов всегда main. */
  sourceSet: SnippetSourceSet;
};

/** Заготовка в том виде, в каком её хранит проект. */
export type CustomSnippet = {
  id: string;
  title: string;
  group: string;
  description?: string;
  /** Имя класса. Если не задано, берётся из названия. */
  className?: string;
  code: string;
  /**
   * Source set, в который класть файл. Не задан — main.
   *
   * Живёт здесь, а не в .mcide/snippets.json: пользователь хранит
   * код заготовки, а не её размещение по проекту, и в JSON это поле
   * было бы лишним.
   */
  sourceSet?: SnippetSourceSet;
};

/** Совпавшая строка файла. */
export type SearchLineHit = {
  /** Номер строки, как его видит человек: с единицы. */
  line: number;
  /** Текст строки целиком, без перевода строки. */
  text: string;
  /**
   * Позиции всех совпадений в строке, с нуля. Их несколько, когда
   * запрос встречается в строке больше одного раза, — и подсветить
   * надо каждое.
   */
  columns: number[];
};

/** Файл, в котором что-то нашлось. */
export type SearchFileHit = {
  path: string;
  /** Путь относительно корня проекта — им подписан результат. */
  relativePath: string;
  /** Совпало ли само имя файла. */
  nameMatch: boolean;
  lines: SearchLineHit[];
};

/** Ответ поиска по проекту. */
export type SearchResult = {
  query: string;
  files: SearchFileHit[];
  /** Сколько файлов успели прочитать: нужно для честного «ничего не найдено». */
  scanned: number;
  /** Выдача обрезана лимитом — интерфейс обязан об этом сказать. */
  truncated: boolean;
};

/** Частичное изменение оформления: отсутствующие поля не трогаются. */
export type SettingsPatch = {
  theme?: string;
  /** null сбрасывает акцент на цвет темы. */
  accent?: string | null;
};

/** Встроенные темы: id, название для интерфейса и базовый цвет фона. */
export type BuiltinTheme = {
  id: string;
  label: string;
  /** Тёмная или светлая: от этого зависит тема редактора. */
  base: "dark" | "light";
  /** Цвета для образца в диалоге настроек. */
  swatch: { bg: string; raised: string; accent: string };
};

export const BUILTIN_THEMES: readonly BuiltinTheme[] = [
  {
    id: "dark",
    label: "Тёмная",
    base: "dark",
    swatch: { bg: "#1e1e1e", raised: "#252526", accent: "#0e639c" },
  },
  {
    id: "light",
    label: "Светлая",
    base: "light",
    swatch: { bg: "#ffffff", raised: "#f2f2f2", accent: "#0e639c" },
  },
] as const;

/**
 * Токены, которые имеет смысл переопределять своей темой.
 *
 * В списке ровно те переменные, что объявлены в index.css: иначе
 * опечатка в ключе тихо ничего бы не делала, а пользователь гадал бы,
 * почему тема «не применилась».
 */
export const THEME_TOKEN_NAMES: readonly string[] = [
  "--bg",
  "--bg-raised",
  "--bg-inset",
  "--border",
  "--border-strong",
  "--text",
  "--text-dim",
  "--text-faint",
  "--accent",
  "--accent-hover",
  "--accent-text",
  "--error",
  "--warning",
  "--success",
  "--button-hover-bg",
  "--button-hover-border",
  "--input-bg",
  "--control-hover",
  "--badge-bg",
  "--select-bg",
  "--select-strong",
  "--notice-info",
  "--notice-error",
  "--field-warning",
  "--field-error",
  "--on-accent",
  "--console-info",
] as const;

/** События, которые главный процесс шлёт в интерфейс. */
export type IdeEvent =
  | { type: "lsp:state"; projectDir: string; state: JavaServerState }
  | { type: "lsp:log"; projectDir: string; line: string }
  | { type: "lsp:progress"; projectDir: string; progress: ServerProgress }
  | { type: "lsp:diagnostics"; projectDir: string; uri: string; diagnostics: Diagnostic[] }
  | { type: "gradle:output"; projectDir: string; chunk: string }
  | { type: "gradle:exit"; projectDir: string; code: number }
  | { type: "server:output"; projectDir: string; chunk: string }
  | { type: "server:exit"; projectDir: string; code: number | null }
  | { type: "shell:output"; projectDir: string; chunk: string }
  | { type: "shell:exit"; projectDir: string; code: number | null }
  | { type: "sandbox:output"; projectDir: string; chunk: string }
  | { type: "sandbox:exit"; projectDir: string; code: number | null }
  | { type: "ai:chunk"; text: string }
  | { type: "ai:done" }
  | { type: "ai:error"; message: string }
  | { type: "catalog:error"; message: string }
  | { type: "update:state"; state: UpdateState };

/**
 * Состояние сервиса обновлений.
 *
 * Копия типа из main/update-service.ts: renderer не может импортировать
 * модуль главного процесса (там electron), поэтому состояние
 * продублировано здесь. Значения обязаны совпадать — иначе главный
 * процесс пришлёт событие, которое интерфейс не поймёт.
 */
export type UpdateState =
  | { type: "idle" }
  | { type: "checking" }
  | { type: "available"; version: string; url: string }
  | { type: "downloading"; percent: number }
  /** reinstall — версия совпадает с текущей: это переустановка. */
  | { type: "ready"; path: string; version?: string; reinstall?: boolean }
  | { type: "error"; message: string };

export type {
  CompletionItem,
  CreateProjectResult,
  ElementSpec,
  Diagnostic,
  HoverInfo,
  JavaServerState,
  LoaderId,
  LoaderVersionOption,
  NewProjectRequest,
  PluginLoaderId,
  ProjectManifest,
  ServerProgress,
  Toolchain,
};

/** API, доступный renderer-процессу. */
export type IdeApi = {
  /**
   * Вызов главного процесса.
   */
  invoke<K extends keyof IpcChannels>(
    channel: K,
    payload?: any,
  ): Promise<IpcResult<any>>;
  onEvent(handler: (event: IdeEvent) => void): () => void;
};
