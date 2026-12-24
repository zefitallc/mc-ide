/**
 * Редактор кода на Monaco.
 *
 * Модель Monaco не совпадает с файлом на диске: пока файл открыт, он
 * живёт в памяти редактора, а на диск попадает по Ctrl+S. Это позволяет
 * не перезагружать файл при переключении вкладок и не терять
 * несохранённые изменения при пересборке Gradle.
 */
import { useEffect, useRef } from "react";
import * as monaco from "monaco-editor";
import { useIdeStore } from "../store.js";
import { applyDiagnostics, registerLanguageProviders } from "../lib/language-bridge.js";
import { isLightTheme } from "../lib/theme.js";
import { lspUriFromPath } from "../lib/uri.js";

/**
 * Определяет язык по расширению.
 *
 * Kotlin подсвечивается, но не уходит в JDT LS: сервер знает только Java,
 * и отправка ему .kt файла дала бы ошибки разбора вместо подсказок.
 */
function languageOf(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".java")) return "java";
  if (lower.endsWith(".kt") || lower.endsWith(".kts")) return "kotlin";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".gradle") || lower.endsWith(".properties") || lower.endsWith(".ini") || lower.endsWith(".editorconfig")) return "ini";
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".sh")) return "shell";
  if (lower.endsWith(".bat") || lower.endsWith(".cmd")) return "bat";
  if (lower.endsWith(".ps1")) return "powershell";
  if (lower.endsWith(".svg") || lower.endsWith(".xml")) return "xml";
  if (lower.endsWith(".c") || lower.endsWith(".h") || lower.endsWith(".cpp") || lower.endsWith(".hpp")) return "cpp";
  if (lower.endsWith(".cs")) return "csharp";
  return "plaintext";
}

export function JavaEditor() {
  const host = useRef<HTMLDivElement | null>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const activeFile = useIdeStore((state) => state.activeFile);
  const files = useIdeStore((state) => state.files);
  const diagnostics = useIdeStore((state) => state.diagnostics);
  const serverState = useIdeStore((state) => state.serverState);
  // Прогресс присылает сам jdtls: он знает, сколько ещё идёт
  // Gradle-импорт, и его проценты меняются осмысленно.
  const progress = useIdeStore((state) => state.progress);
  const updateFileText = useIdeStore((state) => state.updateFileText);
  const saveFile = useIdeStore((state) => state.saveFile);
  const settings = useIdeStore((state) => state.settings);
  const ui = useIdeStore((state) => state.ui);

  // Создаём редактор один раз и переиспользуем для всех файлов:
  // пересоздание Monaco-редактора заметно мерцает.
  useEffect(() => {
    if (!host.current) return;
    registerLanguageProviders();
    const preferences = useIdeStore.getState().ui;

    const instance = monaco.editor.create(host.current, {
      theme: "vs-dark",
      automaticLayout: true,
      fontSize: preferences.editorFontSize,
      fontFamily: '"Cascadia Code", Consolas, "Courier New", monospace',
      minimap: { enabled: preferences.minimap },
      // Java-файлы модов не длинные, а вот имена классов длинные:
      // перенос по словам по умолчанию выключен, но его можно включить
      // в настройках — иногда это удобнее горизонтальной прокрутки.
      wordWrap: preferences.wordWrap ? "on" : "off",
      smoothScrolling: preferences.smoothScrolling,
      renderLineHighlight: preferences.highlightActiveLine ? "line" : "none",
      scrollBeyondLastLine: false,
      renderWhitespace: "selection",
      tabSize: 4,
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: true },
      padding: { top: 8, bottom: 8 },
    });
    editor.current = instance;

    return () => {
      instance.dispose();
      editor.current = null;
    };
  }, []);

  // Настройки вида применяются к уже созданному редактору: Monaco
  // умеет менять их на лету, пересоздавать модель незачем.
  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    instance.updateOptions({
      fontSize: ui.editorFontSize,
      minimap: { enabled: ui.minimap },
      wordWrap: ui.wordWrap ? "on" : "off",
      smoothScrolling: ui.smoothScrolling,
      renderLineHighlight: ui.highlightActiveLine ? "line" : "none",
    });
  }, [ui]);

  // Тема редактора следует за темой интерфейса: Monaco о CSS-переменных
  // :root ничего не знает и рисует текст своим набором цветов. На темной
  // теме нужен тёмный фон подсветки, на светлой — светлый, иначе в
  // редакторе остаётся чёрное пятно посреди окна.
  useEffect(() => {
    if (!settings) return;
    monaco.editor.setTheme(isLightTheme(settings) ? "vs" : "vs-dark");
  }, [settings]);

  // Переход к найденной строке поиска.
  //
  // Отдельный эффект, а не часть переключения файла: Monaco не успевает
  // пересчитать высоту строк в тот же тик, когда сменилась модель, и
  // revealLineInCenter на неготовой модели прокручивает в пустоту.
  const consumeActiveMatch = useIdeStore((state) => state.consumeActiveMatch);
  const activeMatch = useIdeStore((state) => state.search.active);
  useEffect(() => {
    if (activeMatch === null || activeMatch.path !== activeFile) {
      return;
    }
    const instance = editor.current;
    if (!instance) {
      return;
    }
    // Номера строк снаружи — с единицы, в Monaco строки нумеруются с
    // единицы же, а вот колонки в API — с нуля, и приходит она с нуля.
    const line = Math.max(1, activeMatch.line);
    const column = Math.max(1, activeMatch.column + 1);
    instance.revealLineInCenter(line);
    instance.setSelection({
      startLineNumber: line,
      startColumn: column,
      endLineNumber: line,
      endColumn: column + activeMatch.length,
    });
    instance.focus();
    // Совпадение снимается сразу: иначе возврат на эту же вкладку
    // снова прыгал бы к строке, хотя пользователь ушёл читать дальше.
    consumeActiveMatch();
  }, [activeMatch, activeFile, consumeActiveMatch]);

  // Вставка примера из панели «Основы Java». Текст приходит из хранилища,
  // потому что панель и редактор — соседние компоненты без общей ссылки
  // на Monaco. executeEdits сохраняет историю отмены: случайную вставку
  // можно убрать Ctrl+Z, как обычный ввод.
  const editorInsert = useIdeStore((state) => state.editorInsert);
  const consumeEditorInsert = useIdeStore((state) => state.consumeEditorInsert);
  useEffect(() => {
    if (!editorInsert) return;
    const instance = editor.current;
    if (!instance) return;
    const selection = instance.getSelection();
    instance.executeEdits("java-basics", [
      {
        range: selection ?? new monaco.Range(1, 1, 1, 1),
        text: editorInsert.text,
        forceMoveMarkers: true,
      },
    ]);
    instance.focus();
    consumeEditorInsert();
  }, [editorInsert, consumeEditorInsert]);

  // Переключение файла: подменяем модель. Саму модель создаёт Monaco
  // один раз на файл и кэширует, поэтому возврат на прошлую вкладку
  // сохраняет позицию курсора и историю отмены.
  useEffect(() => {
    const instance = editor.current;
    if (!instance || !activeFile) return;

    const file = files.find((item) => item.path === activeFile);
    if (!file) return;

    const uri = monaco.Uri.parse(lspUriFromPath(file.path));
    let model = monaco.editor.getModel(uri);
    if (!model) {
      model = monaco.editor.createModel(file.text, languageOf(file.path), uri);
    } else if (model.getValue() !== file.text) {
      // Расхождение возможно, если файл изменили на диске извне.
      model.setValue(file.text);
    }

    if (instance.getModel() !== model) {
      instance.setModel(model);
    }
  }, [activeFile, files]);

  // Отправка изменений в хранилище и на сервер.
  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;

    let timer: number | null = null;
    let pending: string | null = null;
    const flush = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (pending !== null && activeFile) {
        updateFileText(activeFile, pending);
        pending = null;
      }
    };
    const subscription = instance.onDidChangeModelContent(() => {
      if (!activeFile) return;
      // Текст запоминаем сразу, а отправляем с задержкой: JDT LS
      // пересчитывает выводные типы на каждый символ и заметно
      // тормозит при потоке событий.
      pending = instance.getValue();
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(flush, 350);
    });

    return () => {
      // Отправлять отложенное при размонтировании нельзя: при
      // переключении вкладки он отбрасывался бы вместе с таймером,
      // а при возврате модель перезаписывалась бы старым текстом —
      // последние напечатанные символы пропали бы молча.
      flush();
      subscription.dispose();
    };
  }, [activeFile, updateFileText]);

  // Ctrl+S
  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;

    // addAction, а не addCommand: он возвращает IDisposable,
    // тогда как addCommand отдаёт строку с идентификатором команды,
    // которую нужно отменять отдельным вызовом removeCommand.
    const action = instance.addAction({
      id: "mc-ide.save",
      label: "Сохранить файл",
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: () => {
        if (activeFile) void saveFile(activeFile);
      },
    });
    return () => action.dispose();
  }, [activeFile, saveFile]);

  // Диагностика сервера попадает в редактор.
  useEffect(() => {
    if (!activeFile) return;
    const uri = lspUriFromPath(activeFile);
    const list = diagnostics.get(uri);
    if (list) {
      applyDiagnostics(uri, list);
    } else {
      // Файл вне текущей выборки сервера: снимаем прошлые метки,
      // иначе они остались бы от предыдущего открытия.
      applyDiagnostics(uri, []);
    }
  }, [diagnostics, activeFile]);

  const busy = serverState !== "ready" && serverState !== "stopped";
  // У jdtls шкала доходит до 1100 — это его собственная метрика,
  // а не опечатка, поэтому берём минимум, иначе полоса переполняется.
  const percent = Math.min(
    100,
    progress?.percent ?? (serverState === "importing" ? 70 : 30),
  );

  return (
    <>
      {busy && (
        <div className="progress">
          <div
            className="progress-fill"
            style={{ width: percent + "%" }}
          />
        </div>
      )}
      {busy && progress?.message && (
        <div className="progress-text">{progress.message}</div>
      )}
      <div className="editor-host" ref={host} />
    </>
  );
}