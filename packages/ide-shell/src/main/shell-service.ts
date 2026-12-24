/**
 * Интерактивная консоль: произвольные команды пользователя в каталоге
 * проекта — gradlew, git, скрипты, CLI-утилиты (opencode run и т.п.).
 *
 * Каждая команда — отдельный процесс через системный shell: пользователь
 * пишет строку, main запускает её с cwd проекта и стримит вывод в окно.
 * Так консоль остаётся предсказуемой: известно, когда команда началась и
 * закончилась, её можно прервать, а ввод следующей не смешается с выводом
 * предыдущей. Полноэкранные TUI-программы через пайпы не работают — им
 * нужен настоящий терминал; для них у приложений есть собственный режим.
 */
import { spawn, type ChildProcess } from "node:child_process";

export type ShellEvent =
  | { type: "output"; chunk: string }
  | { type: "exit"; code: number | null };

type Listener = (event: ShellEvent) => void;

export class ShellService {
  #runs = new Map<string, ChildProcess>();
  #starting = new Set<string>();
  #listeners = new Map<string, Set<Listener>>();
  #globalListeners = new Set<(projectDir: string, event: ShellEvent) => void>();

  /** Подписка на события всех проектов — для окна редактора. */
  onAny(listener: (projectDir: string, event: ShellEvent) => void): () => void {
    this.#globalListeners.add(listener);
    return () => {
      this.#globalListeners.delete(listener);
    };
  }

  isRunning(projectDir: string): boolean {
    return this.#runs.has(projectDir) || this.#starting.has(projectDir);
  }

  /** Запускает команду в каталоге проекта. Одна на проект одновременно. */
  run(projectDir: string, command: string): void {
    const trimmed = command.trim();
    if (trimmed === "") {
      return;
    }
    if (this.#runs.has(projectDir) || this.#starting.has(projectDir)) {
      throw new Error(
        "В консоли уже выполняется команда. Дождитесь окончания или нажмите Стоп.",
      );
    }
    this.#starting.add(projectDir);

    const emit = (event: ShellEvent) => {
      for (const listener of this.#listeners.get(projectDir) ?? []) {
        listener(event);
      }
      for (const listener of this.#globalListeners) {
        listener(projectDir, event);
      }
    };

    const finish = (child: ChildProcess, code: number | null) => {
      // error и close приходят оба: завершаем по первому.
      if (this.#runs.get(projectDir) !== child) {
        return;
      }
      this.#runs.delete(projectDir);
      this.#starting.delete(projectDir);
      emit({ type: "exit", code });
    };

    try {
      // shell: true — команда пишется как в терминале, с пайпами,
      // кавычками и переменными окружения. Node оборачивает её в
      // cmd.exe /d /s /c "..." — режим /s отдаёт строку как есть.
      // stdin закрыт: команда получает EOF, интерактивный ввод в v1
      // не поддерживается.
      const child = spawn(trimmed, [], {
        cwd: projectDir,
        shell: true,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      this.#runs.set(projectDir, child);

      const forward = (chunk: Buffer | string) => {
        emit({ type: "output", chunk: chunk.toString() });
      };
      child.stdout?.on("data", forward);
      child.stderr?.on("data", forward);

      child.on("error", (error) => {
        emit({ type: "output", chunk: `Не удалось запустить: ${error.message}\n` });
        finish(child, 1);
      });
      child.on("close", (code) => finish(child, code));
    } catch (error) {
      this.#starting.delete(projectDir);
      throw error;
    }
  }

  /** Прерывает выполняющуюся команду вместе с её дочерними процессами. */
  stop(projectDir: string): void {
    const child = this.#runs.get(projectDir);
    if (!child || child.pid === undefined) {
      return;
    }
    if (process.platform === "win32") {
      // /T обязателен: команда могла запустить свои процессы
      spawn("taskkill", ["/pid", String(child.pid), "/f", "/t"], {
        windowsHide: true,
        stdio: "ignore",
      });
      return;
    }
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }

  /** Останавливает все команды — вызывается при выходе из приложения. */
  stopAll(): void {
    for (const projectDir of [...this.#runs.keys()]) {
      this.stop(projectDir);
    }
  }
}
