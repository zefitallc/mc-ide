/**
 * Запуск программы из песочницы.
 *
 * Сборка идёт обычным Gradle: так подхватываются подключённые в
 * build.gradle библиотеки, а языковой сервер видит тот же classpath.
 * А вот запуск — не Gradle-задача: Gradle не отдаёт программе stdin, а
 * в песочнице ввод с клавиатуры нужен постоянно (Scanner, чтение чисел).
 * Поэтому IDE берёт у Gradle готовый runtime-classpath и запускает
 * `java` сама, оставляя stdin открытым.
 *
 * Поток событий тот же, что у остальных сервисов: output и exit.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  resolveRuntimeJdk,
  runGradle,
  type GradleRun,
} from "@mc-ide/generators";

export type SandboxEvent =
  | { type: "output"; chunk: string }
  | { type: "exit"; code: number | null };

type ActiveRun = {
  /** Пишет строку на stdin программы. false — программа ещё собирается. */
  write: (text: string) => boolean;
  stop: () => void;
};

/** Служебная метка, которой задача Gradle печатает classpath. */
const CLASSPATH_MARKER = "MCIDE_CP=";

export class SandboxService {
  #runs = new Map<string, ActiveRun>();
  #globalListeners = new Set<(projectDir: string, event: SandboxEvent) => void>();

  onAny(listener: (projectDir: string, event: SandboxEvent) => void): () => void {
    this.#globalListeners.add(listener);
    return () => {
      this.#globalListeners.delete(listener);
    };
  }

  isRunning(projectDir: string): boolean {
    return this.#runs.has(projectDir);
  }

  /**
   * Собирает проект и запускает программу. Резолвится, когда программа
   * уже работает: завершение придёт событием exit. Ошибки сборки тоже
   * приходят событиями, а не исключением — иначе renderer показал бы их
   * в диалоге вместо консоли, где виден весь вывод компилятора.
   */
  async start(projectDir: string, javaMajor: number): Promise<void> {
    if (this.#runs.has(projectDir)) {
      throw new Error("Программа уже запущена. Остановите её перед новым запуском.");
    }

    const mainClass = await findMainClass(projectDir);
    if (!mainClass) {
      throw new Error(
        "Не найден класс с методом public static void main. Он нужен, чтобы программе было с чего начаться.",
      );
    }

    const emit = (event: SandboxEvent) => {
      for (const listener of this.#globalListeners) {
        listener(projectDir, event);
      }
    };

    let build: GradleRun | null = null;
    let program: ChildProcess | null = null;
    let stopped = false;

    const active: ActiveRun = {
      write: (text) => {
        if (!program?.stdin?.writable) return false;
        program.stdin.write(text);
        return true;
      },
      stop: () => {
        stopped = true;
        if (program) {
          stopProcessTree(program);
        } else {
          build?.stop();
        }
      },
    };

    // Регистрируемся до сборки: кнопка «Стоп» должна работать и во время
    // компиляции, иначе первый же неудачный запуск не остановить.
    this.#runs.set(projectDir, active);

    // Событие exit должно прийти ровно один раз: после ошибки запуска
    // Node присылает и error, и close, а renderer на второй такое же
    // сообщение дописал бы ещё раз.
    let finished = false;
    const finish = (code: number | null) => {
      if (finished) return;
      finished = true;
      if (this.#runs.get(projectDir) === active) {
        this.#runs.delete(projectDir);
      }
      emit({ type: "exit", code });
    };

    try {
      // Gradle печатает classpath отдельной строкой. Её нельзя показывать
      // пользователю, а обрывки строк могут прийти в разных чанках —
      // поэтому копим буфер и разбираем только целые строки.
      let pending = "";
      let classpath = "";

      const consume = (chunk: string) => {
        pending += chunk;
        const cut = pending.lastIndexOf("\n");
        if (cut < 0) return;
        const complete = pending.slice(0, cut + 1);
        pending = pending.slice(cut + 1);
        const visible: string[] = [];
        for (const line of complete.split(/\r?\n/)) {
          if (line.startsWith(CLASSPATH_MARKER)) {
            classpath = line.slice(CLASSPATH_MARKER.length).trim();
          } else if (line.length > 0) {
            visible.push(line);
          }
        }
        if (visible.length > 0) {
          emit({ type: "output", chunk: visible.join("\n") + "\n" });
        }
      };

      build = await runGradle({
        projectDir,
        task: "classes",
        runtimeJava: javaMajor,
        extraArgs: ["printRuntimeClasspath", "--quiet"],
        onOutput: consume,
      });

      const buildCode = await build.finished;
      // Хвост без перевода строки: последняя строка вывода тоже важна.
      if (pending.length > 0) {
        consume("\n");
      }
      if (stopped) {
        finish(null);
        return;
      }
      if (buildCode !== 0) {
        finish(buildCode);
        return;
      }
      if (!classpath) {
        emit({
          type: "output",
          chunk:
            "Gradle не сообщил classpath запуска. Проверьте, что build.gradle содержит задачу printRuntimeClasspath.\n",
        });
        finish(1);
        return;
      }

      const jdk = await resolveRuntimeJdk(javaMajor);
      const java = join(
        jdk.home,
        "bin",
        process.platform === "win32" ? "java.exe" : "java",
      );

      emit({ type: "output", chunk: `Запуск ${mainClass}…\n` });

      emit({ type: "output", chunk: `Classpath: ${classpath.split(/[;:]/).length} путей\n` });
      program = spawn(
        java,
        [
          "-Dfile.encoding=UTF-8",
          "-Dstdout.encoding=UTF-8",
          "-Dstderr.encoding=UTF-8",
          "-Xms256m",
          "-Xmx512m",
          "-cp",
          classpath,
          mainClass,
        ],
        {
          cwd: projectDir,
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        },
      );

      program.stdout?.on("data", (data: Buffer) => {
        emit({ type: "output", chunk: data.toString() });
      });
      program.stderr?.on("data", (data: Buffer) => {
        emit({ type: "output", chunk: data.toString() });
      });
      // Закрытый stdin — штатная ситуация (программа не читает ввод);
      // без обработчика Node превратил бы её в необработанную ошибку.
      program.stdin?.on("error", () => {});
      program.on("error", (error) => {
        emit({
          type: "output",
          chunk: `Не удалось запустить java: ${error.message}\n`,
        });
        finish(1);
      });
      program.on("close", (code) => {
        if (stopped) {
          emit({ type: "output", chunk: "Программа остановлена\n" });
          finish(null);
        } else {
          emit({ type: "output", chunk: `\n[Процесс завершился с кодом ${code}]\n` });
          finish(code);
        }
      });
    } catch (error) {
      emit({
        type: "output",
        chunk: `${error instanceof Error ? error.message : String(error)}\n`,
      });
      finish(1);
    }
  }

  /** Передаёт строку программе. false — она сейчас не читает ввод. */
  write(projectDir: string, text: string): boolean {
    return this.#runs.get(projectDir)?.write(text) ?? false;
  }

  stop(projectDir: string): void {
    this.#runs.get(projectDir)?.stop();
  }

  stopAll(): void {
    for (const run of this.#runs.values()) {
      run.stop();
    }
    this.#runs.clear();
  }
}

/**
 * Ищет класс с точкой входа.
 *
 * Простой разбор исходников, а не полноценный парсер Java: для песочницы
 * хватает объявления пакета и имени класса. Комментарии вырезаются —
 * иначе пример `main` из закомментированного кода считался бы точкой
 * входа. Если подходящих классов несколько, предпочитается Main.java:
 * именно его создаёт шаблон.
 */
async function findMainClass(projectDir: string): Promise<string | null> {
  const root = join(projectDir, "src", "main", "java");
  const files = await javaFiles(root);
  const candidates: { fqcn: string; file: string }[] = [];

  for (const file of files) {
    const raw = await readFile(file, "utf8");
    const code = stripComments(raw);
    // Имя класса берётся не первым в файле: рядом с Main часто живёт
    // вспомогательный класс, и запуск его вместо точки входа падал бы
    // с «Main method not found».
    const cls = findEntryClass(code);
    if (!cls) continue;
    const pkg = /^\s*package\s+([A-Za-z_][\w.]*)\s*;/m.exec(code)?.[1] ?? "";
    candidates.push({ fqcn: pkg ? `${pkg}.${cls}` : cls, file });
  }

  if (candidates.length === 0) return null;
  const preferred = candidates.find((item) => item.fqcn.endsWith(".Main") || item.fqcn === "Main");
  return (preferred ?? candidates[0]!).fqcn;
}

/**
 * Вырезает комментарии, не трогая строковые литералы.
 *
 * Простая замена по регулярке ломалась бы на `"https://..."`:
 * двойной слэш внутри строки — не комментарий, а после обрезки
 * кавычки переставали быть парными.
 */
function stripComments(code: string): string {
  let out = "";
  for (let i = 0; i < code.length; ) {
    const char = code[i] ?? "";
    const next = code[i + 1];
    if (char === "\"" || char === "'") {
      const end = skipLiteral(code, i);
      out += code.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (char === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      if (end < 0) break;
      // Перевод строки остаётся: по нему ниже ищется объявление пакета.
      i = end;
      continue;
    }
    if (char === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      i = end < 0 ? code.length : end + 2;
      continue;
    }
    out += char;
    i++;
  }
  return out;
}

/**
 * Класс, внутри которого объявлен main.
 *
 * Регулярка находит объявления классов, а скобки проверяются вручную:
 * тело класса — это вложенные блоки, и обычный `[\s\S]*` захватил бы
 * main из соседнего класса в том же файле.
 */
function findEntryClass(code: string): string | null {
  const declaration =
    /\b(?:public\s+|final\s+|abstract\s+)*class\s+([A-Za-z_]\w*)/g;
  let match: RegExpExecArray | null;
  while ((match = declaration.exec(code)) !== null) {
    const open = code.indexOf("{", match.index + match[0].length);
    if (open < 0) continue;
    const close = matchingBrace(code, open);
    if (close < 0) continue;
    const body = code.slice(open + 1, close);
    if (/\bstatic\s+void\s+main\s*\(/.test(body)) {
      return match[1] ?? null;
    }
  }
  return null;
}

/** Позиция парной закрывающей скобки, пропуская строки и символы. */
function matchingBrace(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const char = code[i];
    if (char === "\"" || char === "'") {
      i = skipLiteral(code, i);
      continue;
    }
    if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Индекс закрывающей кавычки литерала. Тройные кавычки текстовых блоков
 * тоже учитываются: в них может встретиться `}` от JSON.
 */
function skipLiteral(code: string, start: number): number {
  if (code.startsWith('"""', start)) {
    const end = code.indexOf('"""', start + 3);
    return end < 0 ? code.length - 1 : end + 2;
  }
  const quote = code[start];
  for (let i = start + 1; i < code.length; i++) {
    if (code[i] === "\\") {
      i++;
      continue;
    }
    if (code[i] === quote) return i;
  }
  return code.length - 1;
}

/** Все .java файлы под каталогом, кроме служебных каталогов сборки. */
async function javaFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await javaFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith(".java")) {
      found.push(full);
    }
  }
  return found;
}

/** Останавливает дерево процессов: у `java` могут быть свои потомки. */
function stopProcessTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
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
