/**
 * Запуск задач Gradle с рассылкой вывода в интерфейс.
 *
 * Один проект — одна задача одновременно: повторный запуск, пока
 * предыдущий не завершён, отклоняется, а не молча запускает вторую.
 */
import { runGradle, type GradleRun, type GradleTaskName } from "@mc-ide/generators";
import { ensureJdk } from "@mc-ide/core";

export type GradleEvent =
  | { type: "output"; chunk: string }
  | { type: "exit"; code: number };

const ALLOWED_TASKS: ReadonlySet<string> = new Set([
  "build",
  "runClient",
  "runServer",
  "runData",
  "clean",
  "test",
]);

type Listener = (event: GradleEvent) => void;

export class GradleService {
  #runs = new Map<string, GradleRun>();
  /** Проекты, у которых запуск ещё не дошёл до процесса: проверка
   * занятости и скачивание JDK занимают минуты, и без этого набора
   * вторая задача успевала бы пройти ту же проверку и запустить
   * второй Gradle поверх первого. */
  #starting = new Set<string>();
  #listeners = new Map<string, Set<Listener>>();
  #globalListeners = new Set<(projectDir: string, event: GradleEvent) => void>();

  /** Подписка на события всех проектов — для окна редактора. */
  onAny(listener: (projectDir: string, event: GradleEvent) => void): () => void {
    this.#globalListeners.add(listener);
    return () => {
      this.#globalListeners.delete(listener);
    };
  }

  on(projectDir: string, listener: Listener): () => void {
    let set = this.#listeners.get(projectDir);
    if (!set) {
      set = new Set();
      this.#listeners.set(projectDir, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  isRunning(projectDir: string): boolean {
    return this.#runs.has(projectDir) || this.#starting.has(projectDir);
  }

  async run(projectDir: string, task: string, runtimeJava: number): Promise<void> {
    if (!ALLOWED_TASKS.has(task)) {
      throw new Error(`Задача ${task} не разрешена`);
    }
    if (this.#runs.has(projectDir) || this.#starting.has(projectDir)) {
      throw new Error("В проекте уже выполняется задача. Дождитесь окончания или нажмите Стоп.");
    }
    // Бронь ставится до первого await: иначе запуск и проверка
    // занятости не атомарны, и гонка воспроизводится.
    this.#starting.add(projectDir);

    const emit = (event: GradleEvent) => {
      for (const listener of this.#listeners.get(projectDir) ?? []) {
        listener(event);
      }
      for (const listener of this.#globalListeners) {
        listener(projectDir, event);
      }
    };

    try {
      // JDK готовим заранее: скачивание 200 МБ не должно начинаться
      // посреди сборки, о которой пользователь думает, что она идёт.
      emit({ type: "output", chunk: `Готовим JDK ${runtimeJava}...\n` });
      await ensureJdk(runtimeJava);

      const gradleRun = await runGradle({
        projectDir,
        task: task as GradleTaskName,
        runtimeJava,
        onOutput: (chunk) => emit({ type: "output", chunk }),
      });
      this.#runs.set(projectDir, gradleRun);

      void gradleRun.finished.then((code) => {
        this.#runs.delete(projectDir);
        emit({ type: "exit", code });
      });
    } finally {
      this.#starting.delete(projectDir);
    }
  }

  stop(projectDir: string): void {
    this.#runs.get(projectDir)?.stop();
  }

  stopAll(): void {
    for (const run of this.#runs.values()) {
      run.stop();
    }
  }
}
