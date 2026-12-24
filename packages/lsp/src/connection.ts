/**
 * Транспорт JSON-RPC по stdio: основа общения с jdtls.
 *
 * Формат LSP — заголовок Content-Length, затем сам JSON. Ничего больше
 * протокол не требует, поэтому транспорт намеренно минимальный: отдельно
 * от сервера его можно использовать для любого языкового сервера.
 */
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

export type RpcId = number | string;

export type MessageHandler = (
  method: string,
  params: unknown,
  id: RpcId | null,
) => void | Promise<void>;

const CONTENT_LENGTH = "Content-Length: ";

/**
 * Соединение с дочерним процессом по stdin/stdout.
 *
 * События:
 *  - "message"  (method, params, id) — входящее сообщение
 *  - "error"    (Error)              — ошибка транспорта
 *  - "close"    ()                   — процесс завершился
 */
export class StdioConnection extends EventEmitter {
  #buffer = Buffer.alloc(0);
  #nextId = 1;
  #pending = new Map<
    RpcId,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  #closed = false;

  constructor(private readonly child: ChildProcess) {
    super();
    child.stdout?.on("data", (chunk: Buffer) => this.#onData(chunk));
    child.stderr?.on("data", (chunk: Buffer) => {
      // stderr у jdtls содержит полезный лог, а не только ошибки
      this.emit("stderr", chunk.toString());
    });
    child.on("close", (code, signal) => {
      this.#closed = true;
      for (const { reject } of this.#pending.values()) {
        reject(new Error(`Языковой сервер завершился (${signal ?? code})`));
      }
      this.#pending.clear();
      this.emit("close", code, signal);
    });
  }

  get isClosed(): boolean {
    return this.#closed;
  }

  /** Отправляет запрос и ждёт ответа. */
  request<T = unknown>(method: string, params: unknown, timeoutMs = 120_000): Promise<T> {
    const id = this.#nextId++;
    const promise = new Promise<T>((resolve, reject) => {
      this.#pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      setTimeout(() => {
        if (this.#pending.delete(id)) {
          reject(new Error(`Таймаут ответа на ${method} (${timeoutMs} мс)`));
        }
      }, timeoutMs).unref?.();
    });
    this.#send({ jsonrpc: "2.0", id, method, params });
    return promise;
  }

  /**
   * Отправляет уведомление — ответ не требуется.
   * params необязателен: часть методов (например exit) по протоколу
   * не принимает аргументов вовсе.
   */
  notify(method: string, params?: unknown): void {
    this.#send({ jsonrpc: "2.0", method, params });
  }

  /** Отвечает на входящий запрос. */
  respond(id: RpcId, result: unknown): void {
    this.#send({ jsonrpc: "2.0", id, result });
  }

  respondError(id: RpcId, code: number, message: string): void {
    this.#send({ jsonrpc: "2.0", id, error: { code, message } });
  }

  #send(message: unknown): void {
    if (this.#closed) {
      throw new Error("Невозможно отправить сообщение: процесс закрыт");
    }
    const json = JSON.stringify(message);
    const payload = Buffer.from(json, "utf8");
    this.child.stdin?.write(`${CONTENT_LENGTH}${payload.length}\r\n\r\n`);
    this.child.stdin?.write(payload);
  }

  #onData(chunk: Buffer): void {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    for (;;) {
      const message = this.#tryRead();
      if (message === null) {
        return;
      }
      this.#dispatch(message);
    }
  }

  /** Возвращает очередное сообщение либо null, если данных пока мало. */
  #tryRead(): Record<string, unknown> | null {
    const separator = this.#buffer.indexOf("\r\n\r\n");
    if (separator === -1) {
      return null;
    }
    const header = this.#buffer.subarray(0, separator).toString("ascii");
    const match = /content-length:\s*(\d+)/i.exec(header);
    if (!match) {
      // Мусор в заголовке: пропускаем его целиком, иначе зациклимся
      this.#buffer = this.#buffer.subarray(separator + 4);
      return this.#tryRead();
    }
    const length = Number.parseInt(match[1]!, 10);
    const start = separator + 4;
    if (this.#buffer.length < start + length) {
      return null;
    }
    const body = this.#buffer.subarray(start, start + length).toString("utf8");
    this.#buffer = this.#buffer.subarray(start + length);
    try {
      return JSON.parse(body) as Record<string, unknown>;
    } catch (error) {
      this.emit("error", new Error(`Некорректный JSON от сервера: ${String(error)}`));
      return this.#tryRead();
    }
  }

  #dispatch(message: Record<string, unknown>): void {
    // Ответ на наш запрос
    if (message.id !== undefined && message.method === undefined) {
      const id = message.id as RpcId;
      const entry = this.#pending.get(id);
      if (entry) {
        this.#pending.delete(id);
        if (message.error) {
          const error = message.error as { code: number; message: string };
          entry.reject(new Error(`${error.message} (код ${error.code})`));
        } else {
          entry.resolve(message.result);
        }
      }
      return;
    }

    const method = String(message.method ?? "");
    const params = message.params;
    const id = (message.id as RpcId | undefined) ?? null;

    if (id === null) {
      this.emit("notification", method, params);
    } else {
      this.emit("request", method, params, id);
    }
    this.emit("message", method, params, id);
  }

  /** Закрывает stdin, давая серверу завершиться штатно. */
  dispose(): void {
    this.#closed = true;
    this.child.stdin?.end();
  }
}
