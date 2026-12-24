/**
 * Менеджер языковых серверов: по одному JDT LS на открытый проект.
 *
 * Серверы тяжёлые (Gradle-импорт занимает минуты и держит память),
 * поэтому закрытые проекты освобождаются, а не копятся.
 */
import { JavaLanguageServer } from "@mc-ide/lsp";
import type { Diagnostic, JavaServerState, ServerProgress } from "@mc-ide/lsp";

export type LspEvent =
  | { type: "state"; state: JavaServerState }
  | { type: "log"; line: string }
  | { type: "progress"; progress: ServerProgress }
  | { type: "diagnostics"; uri: string; diagnostics: Diagnostic[] };

type Listener = (event: LspEvent) => void;

export class LspService {
  #servers = new Map<string, JavaLanguageServer>();
  #listeners = new Map<string, Set<Listener>>();
  #globalListeners = new Set<(projectDir: string, event: LspEvent) => void>();

  /** Подписка на события всех проектов сразу — для окна редактора. */
  onAny(listener: (projectDir: string, event: LspEvent) => void): () => void {
    this.#globalListeners.add(listener);
    return () => {
      this.#globalListeners.delete(listener);
    };
  }

  /** Подписка на события конкретного проекта. Возвращает функцию отписки. */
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

  async start(projectDir: string, javaHome: string): Promise<void> {
    const existing = this.#servers.get(projectDir);
    if (existing) {
      // Сервер уже есть — и запущенный, и ещё стартующий: второй экземпляр
      // спорил бы за тот же Gradle-импорт и удваивал бы память.
      return;
    }
    const server = new JavaLanguageServer();
    this.#servers.set(projectDir, server);

    const emit = (event: LspEvent) => {
      for (const listener of this.#listeners.get(projectDir) ?? []) {
        listener(event);
      }
      for (const listener of this.#globalListeners) {
        listener(projectDir, event);
      }
    };
    server.on("state", (state) => emit({ type: "state", state }));
    server.on("log", (line) => emit({ type: "log", line }));
    server.on("progress", (progress) => emit({ type: "progress", progress }));
    server.on("diagnostics", (uri, diagnostics) =>
      emit({ type: "diagnostics", uri, diagnostics }),
    );

    await server.start({ projectDir, javaHome });
  }

  async stop(projectDir: string): Promise<void> {
    const server = this.#servers.get(projectDir);
    if (!server) {
      return;
    }
    this.#servers.delete(projectDir);
    await server.stop();
  }

  /** Останавливает все серверы — вызывается при выходе из приложения. */
  async stopAll(): Promise<void> {
    await Promise.all([...this.#servers.keys()].map((dir) => this.stop(dir)));
  }

  #require(projectDir: string): JavaLanguageServer {
    const server = this.#servers.get(projectDir);
    if (!server) {
      throw new Error("Проект не открыт в редакторе");
    }
    return server;
  }

  open(projectDir: string, uri: string, text: string) {
    void this.#require(projectDir).openDocument(uri, "java", text);
  }

  change(projectDir: string, uri: string, version: number, text: string) {
    void this.#require(projectDir).changeDocument(uri, version, text);
  }

  save(projectDir: string, uri: string, text: string) {
    this.#require(projectDir).saveDocument(uri, text);
  }

  close(projectDir: string, uri: string) {
    void this.#require(projectDir).closeDocument(uri);
  }

  completion(projectDir: string, uri: string, line: number, character: number) {
    return this.#require(projectDir).completion(uri, { line, character });
  }

  hover(projectDir: string, uri: string, line: number, character: number) {
    return this.#require(projectDir).hover(uri, { line, character });
  }

  definition(projectDir: string, uri: string, line: number, character: number) {
    return this.#require(projectDir).definition(uri, { line, character });
  }

  diagnostics(projectDir: string, uri: string): Diagnostic[] {
    try {
      return this.#require(projectDir).diagnosticsFor(uri);
    } catch {
      return [];
    }
  }
}
