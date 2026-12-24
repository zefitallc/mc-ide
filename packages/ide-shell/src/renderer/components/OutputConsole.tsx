/**
 * Консоль: вывод сборки Gradle и команды пользователя.
 *
 * Команда пишется в строке ввода внизу и запускается в каталоге проекта —
 * как в терминале, но с выводом в общий журнал. Автопрокрутка отключается,
 * как только пользователь ушёл вверх: иначе невозможно читать ошибку,
 * которую сборка только что вывела на три экрана выше.
 */
import { useEffect, useRef, useState } from "react";
import { useIdeStore } from "../store.js";

/**
 * История команд живёт на уровне модуля: консоль закрывают и открывают,
 * а набранное должно переживать это.
 */
const shellHistory: string[] = [];
const HISTORY_LIMIT = 100;

export function OutputConsole() {
  const lines = useIdeStore((state) => state.console);
  const clearConsole = useIdeStore((state) => state.clearConsole);
  const serverLog = useIdeStore((state) => state.serverLog);
  const shellRunning = useIdeStore((state) => state.shellRunning);
  const runShellCommand = useIdeStore((state) => state.runShellCommand);
  const stopShell = useIdeStore((state) => state.stopShell);
  const sandboxRunning = useIdeStore((state) => state.sandboxRunning);
  const sendSandboxInput = useIdeStore((state) => state.sendSandboxInput);
  const stopSandbox = useIdeStore((state) => state.stopSandbox);
  const consoleFontSize = useIdeStore((state) => state.ui.consoleFontSize);
  const output = useRef<HTMLPreElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const pinned = useRef(true);

  const [command, setCommand] = useState("");
  /** Позиция в истории; null — черновик, число — индекс, history.length — вернулись к черновику. */
  const [historyPos, setHistoryPos] = useState<number | null>(null);
  const draft = useRef("");

  useEffect(() => {
    const element = output.current;
    if (element && pinned.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [lines]);

  const run = () => {
    // Пока работает программа песочницы, та же строка уходит ей на stdin,
    // а не запускает shell-команду: иначе Scanner и терминал дрались бы
    // за один и тот же ввод.
    if (sandboxRunning) {
      const line = command;
      setCommand("");
      setHistoryPos(null);
      draft.current = "";
      // Пустая строка — тоже ввод: nextLine() ждёт именно Enter.
      void sendSandboxInput(line);
      return;
    }
    const trimmed = command.trim();
    if (!trimmed || shellRunning) return;
    if (shellHistory[shellHistory.length - 1] !== trimmed) {
      shellHistory.push(trimmed);
      if (shellHistory.length > HISTORY_LIMIT) {
        shellHistory.shift();
      }
    }
    setHistoryPos(null);
    draft.current = "";
    setCommand("");
    void runShellCommand(trimmed);
  };

  const walkHistory = (delta: 1 | -1) => {
    if (shellHistory.length === 0) return;
    let pos = historyPos ?? shellHistory.length;
    if (delta === -1) {
      if (pos === 0) return;
      if (pos === shellHistory.length) {
        draft.current = command;
      }
      pos -= 1;
    } else {
      if (pos >= shellHistory.length) return;
      pos += 1;
    }
    setHistoryPos(pos);
    setCommand(pos === shellHistory.length ? draft.current : (shellHistory[pos] ?? ""));
  };

  return (
    <div className="console">
      <header>
        <span>Консоль</span>
        {serverLog.length > 0 && (
          <span title={serverLog.slice(-5).join("\n")}>
            · редактор: {serverLog[serverLog.length - 1]}
          </span>
        )}
        <div className="spacer" />
        <button
          onClick={() => {
            pinned.current = true;
            clearConsole();
          }}
        >
          Очистить
        </button>
      </header>

      <pre
        className="console-output"
        ref={output}
        style={{ fontSize: consoleFontSize }}
        onScroll={(event) => {
          const element = event.currentTarget;
          // Признак «пользователь внизу» — зазор меньше одной строки.
          pinned.current =
            element.scrollHeight - element.scrollTop - element.clientHeight < 20;
        }}
      >
        {lines.map((line) => (
          <div key={line.id} className={`console-line ${line.kind}`}>
            {line.text || " "}
          </div>
        ))}
      </pre>

      <div className="console-input-row">
        <span className="console-prompt">
          {sandboxRunning ? "↵" : shellRunning ? "…" : ">"}
        </span>
        <input
          ref={input}
          value={command}
          disabled={shellRunning}
          style={{ fontSize: consoleFontSize }}
          placeholder={
            sandboxRunning
              ? "Ввод для программы: строка уйдёт на stdin по Enter"
              : shellRunning
                ? "Команда выполняется — «Стоп» её прервёт"
                : "Команда в каталоге проекта: gradlew build, git status, opencode run ..."
          }
          onChange={(event) => {
            setCommand(event.target.value);
            setHistoryPos(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              run();
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              walkHistory(-1);
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              walkHistory(1);
            }
          }}
        />
        {sandboxRunning ? (
          <button className="danger" onClick={() => void stopSandbox()}>
            Стоп
          </button>
        ) : (
          shellRunning && (
            <button className="danger" onClick={() => void stopShell()}>
              Стоп
            </button>
          )
        )}
      </div>
    </div>
  );
}
