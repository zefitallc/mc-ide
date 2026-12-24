/**
 * Подключение нейросети.
 *
 * Работает с любым OpenAI-совместимым API: OpenAI, OpenRouter, локальные
 * Ollama и LM Studio — у всех один POST /chat/completions. Ответ стримится
 * через SSE и уходит в окно событиями ai:chunk.
 *
 * Запрос выполняет главный процесс: у renderer жёсткий CSP без выхода
 * в сеть, и это граница доверия, а не случайность. Ключ API хранится
 * только в config/settings.json каталога данных IDE и в интерфейс
 * не возвращается — наружу отдаётся лишь факт его наличия.
 */
import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { paths } from "@mc-ide/core";
import type { AiChatMessage, AiInfo } from "../shared/api.js";

export type AiEvent =
  | { type: "chunk"; text: string }
  | { type: "done" }
  | { type: "error"; message: string };

type Settings = {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
};

type StoredSettings = {
  ai?: Settings;
};

const SYSTEM_PROMPT =
  "Ты встроенный помощник IDE mc-ide для разработки модов Minecraft " +
  "(Java, Gradle, Fabric, NeoForge). Отвечай по-русски, кратко и по делу. " +
  "Код оформляй блоками и указывай путь к файлу, если он известен.";

export class AiService {
  #listeners = new Set<(event: AiEvent) => void>();
  #abort: AbortController | null = null;

  on(listener: (event: AiEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  getState(): AiInfo {
    const settings = this.#readSettingsSync().ai ?? {};
    const configured = Boolean(settings.baseUrl && settings.model);
    return {
      configured,
      baseUrl: settings.baseUrl ?? "",
      model: settings.model ?? "",
      apiKeySet: Boolean(settings.apiKey),
    };
  }

  /** Сохраняет настройки. Пустой apiKey оставляет прежний ключ. */
  async configure(input: { baseUrl: string; apiKey?: string; model: string }): Promise<AiInfo> {
    const baseUrl = input.baseUrl.trim().replace(/\/+$/, "");
    const model = input.model.trim();
    if (baseUrl === "" || model === "") {
      throw new Error("Нужны адрес API и имя модели.");
    }
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new Error(`Адрес API не похоже на URL: ${baseUrl}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Адрес API должен начинаться с http:// или https://");
    }

    const stored = await this.#readSettings();
    const apiKey = input.apiKey?.trim();
    stored.ai = {
      baseUrl,
      model,
      ...(apiKey ? { apiKey } : stored.ai?.apiKey ? { apiKey: stored.ai.apiKey } : {}),
    };
    await this.#writeSettings(stored);
    return this.getState();
  }

  /**
   * Отправляет разговор в модель и стримит ответ событиями.
   * Разрешён один поток за раз: новый запрос прерывает предыдущий.
   */
  async chat(messages: AiChatMessage[]): Promise<void> {
    const settings = (await this.#readSettings()).ai ?? {};
    if (!settings.baseUrl || !settings.model) {
      throw new Error("Нейросеть не подключена — заполните настройки в панели.");
    }

    this.stop();
    const controller = new AbortController();
    this.#abort = controller;

    const emit = (event: AiEvent) => {
      for (const listener of this.#listeners) {
        listener(event);
      }
    };

    try {
      const response = await fetch(`${settings.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: settings.model,
          // Системная подсказка задаёт роль: пользователь её не пишет.
          messages: [{ role: "system", content: SYSTEM_PROMPT }, ...messages],
          stream: true,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = (await response.text().catch(() => "")).slice(0, 300);
        throw new Error(`HTTP ${response.status} от ${settings.baseUrl}: ${body}`);
      }
      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error("Ответ без тела — сервер не поддерживает потоковый режим.");
      }

      // SSE: строки «data: {...}», разделённые пустой строкой. Собираем
      // буфер вручную — один chunk может содержать несколько событий
      // или обрезать событие посередине.
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) {
            continue;
          }
          const payload = trimmed.slice(5).trim();
          if (payload === "[DONE]") {
            emit({ type: "done" });
            return;
          }
          try {
            const parsed = JSON.parse(payload) as {
              choices?: { delta?: { content?: string } }[];
            };
            const text = parsed.choices?.[0]?.delta?.content;
            if (text) {
              emit({ type: "chunk", text });
            }
          } catch {
            // Служебные строки и комментарии протокола пропускаем.
          }
        }
      }
      emit({ type: "done" });
    } catch (error) {
      if (controller.signal.aborted) {
        emit({ type: "done" });
        return;
      }
      emit({
        type: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      if (this.#abort === controller) {
        this.#abort = null;
      }
    }
  }

  /** Прерывает текущий поток ответа. */
  stop(): void {
    this.#abort?.abort();
  }

  #readSettingsSync(): StoredSettings {
    // Синхронное чтение только для getState(): вызовы IPC не должны
    // быть асинхронными там, где renderer ждёт мгновенного ответа.
    try {
      return JSON.parse(readFileSync(paths.configFile, "utf8")) as StoredSettings;
    } catch {
      return {};
    }
  }

  async #readSettings(): Promise<StoredSettings> {
    try {
      return JSON.parse(await readFile(paths.configFile, "utf8")) as StoredSettings;
    } catch {
      return {};
    }
  }

  async #writeSettings(stored: StoredSettings): Promise<void> {
    await mkdir(dirname(paths.configFile), { recursive: true });
    await writeFile(
      paths.configFile,
      `${JSON.stringify(stored, null, 2)}\n`,
      "utf8",
    );
  }
}
