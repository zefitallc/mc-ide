/**
 * Рабочее окно проекта: панель инструментов, дерево файлов,
 * редактор, консоль Gradle и команд, панель нейросети.
 */
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { useIdeStore } from "../store.js";
import { call } from "../lib/bridge.js";
import { ProjectFiles } from "./ProjectFiles.js";
import { EditorTabs } from "./EditorTabs.js";
import { JavaEditor } from "./JavaEditor.js";
import { ImagePreview } from "./ImagePreview.js";
import { NewElementDialog } from "./NewElementDialog.js";
import { LibraryPanel } from "./LibraryPanel.js";
import { SnippetsPanel } from "./SnippetsPanel.js";
import { JavaBasicsPanel } from "./JavaBasicsPanel.js";
import { OutputConsole } from "./OutputConsole.js";
import { StatusBar } from "./StatusBar.js";
import { AiPanel } from "./AiPanel.js";
import { ToolbarIcon } from "./ToolbarIcon.js";
import { LOADER_TITLES } from "../../shared/api.js";
import { JarAnalyzerPanel } from "./JarAnalyzerPanel.js";
import { ServerPanel } from "./ServerPanel.js";
import { ModrinthBrowser } from "./ModrinthBrowser.js";

const CONSOLE_MIN = 120;
const CONSOLE_MAX = 700;
const CONSOLE_DEFAULT = 260;
const CONSOLE_STORAGE_KEY = "mc-ide.consoleHeight";

function loadConsoleHeight(): number {
  const raw = window.localStorage.getItem(CONSOLE_STORAGE_KEY);
  const parsed = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(parsed) ? Math.min(CONSOLE_MAX, Math.max(CONSOLE_MIN, parsed)) : CONSOLE_DEFAULT;
}

/** Раскладка рабочей области: колонки дерева/ИИ и высота консоли. */
function gridStyle(
  consoleOpen: boolean,
  aiOpen: boolean,
  consoleHeight: number,
  sidebarWidth: number,
): CSSProperties {
  return {
    gridTemplateColumns: aiOpen
      ? `${sidebarWidth}px minmax(0, 1fr) 380px`
      : `${sidebarWidth}px minmax(0, 1fr)`,
    ...(consoleOpen ? { gridTemplateRows: `1fr 5px ${consoleHeight}px` } : {}),
  };
}

export function ProjectWorkspace() {
  const manifest = useIdeStore((state) => state.manifest);
  const projectDir = useIdeStore((state) => state.projectDir);
  const closeProject = useIdeStore((state) => state.closeProject);
  const runGradle = useIdeStore((state) => state.runGradle);
  const stopGradle = useIdeStore((state) => state.stopGradle);
  const gradleRunning = useIdeStore((state) => state.gradleRunning);
  const serverRunning = useIdeStore((state) => state.serverRunning);
  const startServer = useIdeStore((state) => state.startServer);
  const stopServer = useIdeStore((state) => state.stopServer);
  const activeFile = useIdeStore((state) => state.activeFile);
  const updateState = useIdeStore((state) => state.updateState);
  const aiOpen = useIdeStore((state) => state.aiOpen);
  const setAiOpen = useIdeStore((state) => state.setAiOpen);
  const libraryOpen = useIdeStore((state) => state.libraryOpen);
  const setLibraryOpen = useIdeStore((state) => state.setLibraryOpen);
  const library = useIdeStore((state) => state.library);
  /** Правится ли чей-то элемент: тогда диалог открыт поверх панели. */
  const editing = useIdeStore((state) => state.editing);
  const setSettingsOpen = useIdeStore((state) => state.setSettingsOpen);
  const setGuiStudioOpen = useIdeStore((state) => state.setGuiStudioOpen);
  const snippetsOpen = useIdeStore((state) => state.snippetsOpen);
  const setSnippetsOpen = useIdeStore((state) => state.setSnippetsOpen);
  const javaBasicsOpen = useIdeStore((state) => state.javaBasicsOpen);
  const setJavaBasicsOpen = useIdeStore((state) => state.setJavaBasicsOpen);
  const sandboxRunning = useIdeStore((state) => state.sandboxRunning);
  const runSandbox = useIdeStore((state) => state.runSandbox);
  const stopSandbox = useIdeStore((state) => state.stopSandbox);
  const ui = useIdeStore((state) => state.ui);
  const setUi = useIdeStore((state) => state.setUi);

  // Панель консоли скрыта по умолчанию: до первой сборки она пустая,
  // а места на экране мало.
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleHeight, setConsoleHeight] = useState(loadConsoleHeight);
  const [elementDialogOpen, setElementDialogOpen] = useState(false);
  const [jarPanelOpen, setJarPanelOpen] = useState(false);
  const [serverPanelOpen, setServerPanelOpen] = useState(false);
  const [modrinthOpen, setModrinthOpen] = useState(false);
  const endDrag = useRef<(() => void) | null>(null);
  const endSidebarDrag = useRef<(() => void) | null>(null);

  const files = useIdeStore((state) => state.files);
  const showNotice = useIdeStore((state) => state.showNotice);
  // Картинки открываются в просмотрщике, текст — в Monaco.
  const activeIsImage =
    activeFile !== null && files.find((item) => item.path === activeFile)?.kind === "image";

  /**
   * «Установить … и перезапустить».
   *
   * Ошибку главного процесса (например, установщик не готов) обязательно
   * показываем уведомлением: раньше вызов шёл в `void call(...)`, и при сбое
   * кнопка просто «ничего не делала».
   */
  const installUpdate = async (path: string) => {
    try {
      await call("update:install", { path });
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  /** Проверка обновлений с понятным итогом: молчаливый «idle» выглядел
   *  как сломанная кнопка — пользователь не видел никакого ответа. */
  const checkUpdates = async () => {
    try {
      await call("update:check");
      const state = useIdeStore.getState().updateState;
      if (state.type === "idle") {
        showNotice("info", "Обновлений нет — у вас последняя версия mc-ide.");
      } else if (state.type === "ready") {
        showNotice(
          "info",
          state.reinstall
            ? `Найден установщик версии ${state.version} — она совпадает с текущей. Нажмите «Переустановить», если сборку пересобрали под тем же номером.`
            : `Найден установщик версии ${state.version}. Нажмите «Установить», чтобы обновиться.`,
        );
      } else if (state.type === "available") {
        showNotice("info", `Доступна версия ${state.version}. Нажмите «Обновить», чтобы скачать.`);
      }
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  /**
   * Ручной выбор установщика.
   *
   * Нужна тем, у кого сборка лежит не там, где её ищет сервис: без
   * неё кнопка обновления оставалась бы без результата.
   */
  const pickInstaller = async () => {
    try {
      const { picked } = await call("update:pick");
      if (!picked) return;
      const state = useIdeStore.getState().updateState;
      if (state.type === "ready") {
        showNotice("info", `Установщик выбран. Нажмите «Установить», чтобы поставить его.`);
      }
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  // Если тянуть за хэндл и окно закроется посреди перетаскивания,
  // слушатели обязаны сняться.
  useEffect(
    () => () => {
      endDrag.current?.();
      endSidebarDrag.current?.();
    },
    [],
  );

  const startDrag = (event: ReactMouseEvent) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = consoleHeight;
    const onMove = (move: globalThis.MouseEvent) => {
      setConsoleHeight(Math.min(CONSOLE_MAX, Math.max(CONSOLE_MIN, startHeight + (startY - move.clientY))));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.classList.remove("console-resizing");
      endDrag.current = null;
      setConsoleHeight((height) => {
        window.localStorage.setItem(CONSOLE_STORAGE_KEY, String(height));
        return height;
      });
    };
    endDrag.current = onUp;
    document.body.classList.add("console-resizing");
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  /** Перетаскивание правой границы панели файлов. */
  const startSidebarDrag = (event: ReactMouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = ui.sidebarWidth;
    const onMove = (move: globalThis.MouseEvent) => {
      setUi({
        sidebarWidth: Math.min(460, Math.max(200, startWidth + (move.clientX - startX))),
      });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.classList.remove("sidebar-resizing");
      endSidebarDrag.current = null;
    };
    endSidebarDrag.current = onUp;
    document.body.classList.add("sidebar-resizing");
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const loader = manifest?.loader;
  const hasGradle = loader != null && loader !== "datapack";
  const isMod = loader === "fabric" || loader === "neoforge";
  const isSandbox = loader === "sandbox";
  const isPlugin =
    loader === "paper" || loader === "spigot" || loader === "purpur" || loader === "folia";

  return (
    <div className="workspace">
      <div className="toolbar">
        <span className="project-name">{manifest?.name ?? "Проект"}</span>
        {manifest && (
          <>
            <span className="badge">{LOADER_TITLES[manifest.loader] ?? manifest.loader}</span>
            {/* У песочницы версии игры нет — пустой бейдж «MC » не нужен. */}
            {manifest.gameVersion && <span className="badge">MC {manifest.gameVersion}</span>}
          </>
        )}
        <div className="spacer" />
        {sandboxRunning ? (
          <button
            className="danger"
            onClick={() => void stopSandbox()}
            title="Остановить программу (Ctrl+C)"
          >
            <ToolbarIcon name="stop" />
          </button>
        ) : gradleRunning ? (
          <button
            className="danger"
            onClick={() => void stopGradle()}
            title="Остановить сборку"
          >
            <ToolbarIcon name="stop" />
          </button>
        ) : (
          <>
            {hasGradle && (
              <button
                onClick={() => void runGradle("build")}
                title="Собрать проект"
              >
                <ToolbarIcon name="build" />
              </button>
            )}
            {isMod && (
              <button
                className="primary"
                onClick={() => void runGradle("runClient")}
                title="Запустить игру"
              >
                <ToolbarIcon name="play" />
              </button>
            )}
            {isSandbox && (
              <button
                className="primary"
                onClick={() => {
                  // Программа печатает в консоль — показываем её сразу,
                  // иначе запуск выглядит как «ничего не произошло».
                  setConsoleOpen(true);
                  void runSandbox();
                }}
                title="Собрать и запустить программу"
              >
                <ToolbarIcon name="play" />
              </button>
            )}
          </>
        )}
        {isPlugin &&
          (serverRunning ? (
            <button
              className="danger"
              onClick={() => void stopServer()}
              title="Остановить сервер"
            >
              <ToolbarIcon name="server-stop" />
            </button>
          ) : loader === "spigot" ? (
            // У disabled-кнопки нет собственного tooltip: подсказку
            // показываем на обёртке.
            <span title="Ядро Spigot собирается из исходников через BuildTools — запуск в IDE не поддерживается">
              <button className="primary" disabled>
                <ToolbarIcon name="server" />
              </button>
            </span>
          ) : (
            <>
              <button
                className="primary"
                onClick={() => void startServer()}
                title="Запустить сервер"
              >
                <ToolbarIcon name="server" />
              </button>
              <button
                className={serverPanelOpen ? "toggled" : ""}
                onClick={() => setServerPanelOpen((open) => !open)}
                title="Управление локальным сервером плагинов"
              >
                <ToolbarIcon name="settings" />
              </button>
            </>
          ))}
        <button
          className={consoleOpen ? "toggled" : ""}
          onClick={() => setConsoleOpen((open) => !open)}
          title={consoleOpen ? "Скрыть консоль" : "Показать консоль"}
        >
          <ToolbarIcon name="console" />
        </button>
        <button
          className={jarPanelOpen ? "toggled" : ""}
          onClick={() => setJarPanelOpen((open) => !open)}
          title="Анализ JAR / Скачать по URL / Создать аддон (плагины и моды)"
        >
          <ToolbarIcon name="external" />
        </button>
        <button
          className={modrinthOpen ? "toggled" : ""}
          onClick={() => setModrinthOpen((open) => !open)}
          title="Встроенная библиотека Modrinth"
        >
          <ToolbarIcon name="search" />
        </button>
        <button
          onClick={() => setGuiStudioOpen(true)}
          title="GUI-студия: конструктор интерфейсов Minecraft (меню сервера, кнопки, иконки, экспорт в код и ZIP)"
        >
          <ToolbarIcon name="gui" />
        </button>
        {isMod && (
          <>
            <button
              onClick={() => setElementDialogOpen(true)}
              title="Создать блок или предмет"
            >
              <ToolbarIcon name="blocks" />
            </button>
            <button
              className={libraryOpen ? "toggled" : ""}
              onClick={() => {
                const next = !libraryOpen;
                setLibraryOpen(next);
                if (next) void useIdeStore.getState().loadLibrary();
              }}
              title={`Библиотека созданных блоков и предметов${library.length > 0 ? ` (${library.length})` : ""}`}
            >
              <ToolbarIcon name="library" />
            </button>
          </>
        )}
        <button
          className={aiOpen ? "toggled" : ""}
          onClick={() => setAiOpen(!aiOpen)}
          title="Панель нейросети"
        >
          <ToolbarIcon name="ai" />
        </button>
        <button
          onClick={() => {
            if (projectDir) void call("shell:openPath", { path: projectDir });
          }}
          title="Открыть папку проекта в проводнике"
        >
          <ToolbarIcon name="folder" />
        </button>
        {updateState.type === "available" && (
          <button
            className="primary"
            onClick={() => void call("update:download", { url: updateState.url })}
          >
            Обновить до {updateState.version}
          </button>
        )}
        {updateState.type === "ready" && (
          <button
            className="primary"
            onClick={() => void installUpdate(updateState.path)}
            title="Запустить установщик: IDE закроется, обновится и откроется снова"
          >
            {updateState.reinstall
              ? `Переустановить${updateState.version ? ` ${updateState.version}` : ""} и перезапустить`
              : `Установить ${updateState.version ?? ""} и перезапустить`}
          </button>
        )}
        {updateState.type === "downloading" && (
          <span className="badge">Скачивание {updateState.percent}%</span>
        )}
        {updateState.type === "checking" && (
          <span className="badge">Проверяем обновления…</span>
        )}
        {updateState.type === "error" && (
          <span className="badge">Ошибка: {updateState.message}</span>
        )}
        <button onClick={() => void checkUpdates()} title="Проверить обновления">
          <ToolbarIcon name="update" />
        </button>
        <button
          onClick={() => void pickInstaller()}
          title="Указать установщик вручную, если сборка лежит не в папке dist"
        >
          <ToolbarIcon name="folder" />
        </button>
        <button onClick={() => void closeProject()} title="Закрыть проект">
          <ToolbarIcon name="close" />
        </button>
        {isSandbox ? (
          <button
            className={javaBasicsOpen ? "toggled" : ""}
            onClick={() => setJavaBasicsOpen(!javaBasicsOpen)}
            title="Основы Java: типы данных, ввод-вывод, циклы, библиотеки"
          >
            <ToolbarIcon name="book" />
          </button>
        ) : (
          <button
            className={snippetsOpen ? "toggled" : ""}
            onClick={() => setSnippetsOpen(!snippetsOpen)}
            title="Готовые куски кода: лук, фейерверк, события и команды"
          >
            <ToolbarIcon name="snippets" />
          </button>
        )}
        <button
          onClick={() => setSettingsOpen(true)}
          title="Тема оформления и акцентный цвет"
        >
          <ToolbarIcon name="settings" />
        </button>
      </div>

      <div
        className={consoleOpen ? "workarea with-console" : "workarea"}
        style={gridStyle(consoleOpen, aiOpen, consoleHeight, ui.sidebarWidth)}
      >
        <ProjectFiles />

        <div
          className="sidebar-resizer"
          style={{ left: ui.sidebarWidth, bottom: consoleOpen ? consoleHeight + 5 : 0 }}
          onMouseDown={startSidebarDrag}
          onDoubleClick={() => setUi({ sidebarWidth: 260 })}
          title="Потяните, чтобы изменить ширину панели файлов. Двойной клик — сбросить"
        />

        <div className="editor-area">
          <EditorTabs />
          {activeFile ? (
            activeIsImage ? <ImagePreview /> : <JavaEditor />
          ) : (
            <div className="editor-empty">
              {isSandbox
                ? "Выберите файл слева. Начните с Main.java в src/main/java."
                : "Выберите файл слева. Обычно это класс мода в src/main/java."}
            </div>
          )}
        </div>

        {jarPanelOpen && <JarAnalyzerPanel onClose={() => setJarPanelOpen(false)} />}
        {modrinthOpen && <ModrinthBrowser onClose={() => setModrinthOpen(false)} onDownloaded={() => { setJarPanelOpen(true); showNotice("info", "JAR скачан, можно проанализировать в панели JAR"); }} />}
        {serverPanelOpen && isPlugin && <ServerPanel onClose={() => setServerPanelOpen(false)} />}
        {elementDialogOpen && !editing && <NewElementDialog onClose={() => setElementDialogOpen(false)} />}
        {editing && <NewElementDialog onClose={() => {}} />}
        {libraryOpen && !editing && <LibraryPanel />}
        {snippetsOpen && !editing && !isSandbox && <SnippetsPanel />}
        {javaBasicsOpen && !editing && isSandbox && <JavaBasicsPanel />}

        {aiOpen && <AiPanel />}

        {consoleOpen && (
          <>
            {/* Перетаскиваемый разделитель между редактором и консолью. */}
            <div
              className="resize-handle"
              title="Потяните, чтобы изменить высоту консоли"
              onMouseDown={startDrag}
            />
            <OutputConsole />
          </>
        )}
      </div>

      <StatusBar />
    </div>
  );
}
