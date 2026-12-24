/**
 * Preload: единственный мост между main и renderer.
 *
 * contextBridge не пропускает в renderer ничего, кроме перечисленных
 * здесь методов. Ни fs, ни ipcRenderer, ни require в интерфейсе нет.
 *
 * Белый список каналов берётся из контракта, а не пишется здесь руками:
 * иначе канал можно было бы добавить в контракт и забыть открыть —
 * и он молча не работал бы.
 *
 * Белый список каналов берётся из контракта, а не пишется здесь
 * руками: иначе канал можно было бы добавить в контракт и забыть
 * открыть, и он молча не работал бы.
 */
import { contextBridge, ipcRenderer } from "electron";
import { IPC_CHANNEL_NAMES } from "../shared/api.js";
import type { IpcResult, IdeApi, IdeEvent } from "../shared/api.js";

const CHANNELS: ReadonlySet<string> = new Set(IPC_CHANNEL_NAMES);

const api: IdeApi = {
  async invoke(channel, payload) {
    if (!CHANNELS.has(channel)) {
      return { ok: false, error: `Неизвестный канал ${String(channel)}` } as IpcResult<never>;
    }
    // Приведение необходимо: ipcRenderer.invoke не знает про наши типы,
    // а проверить соответствие реально только на стороне renderer.
    return (await ipcRenderer.invoke(channel, payload)) as IpcResult<never>;
  },

  onEvent(handler: (event: IdeEvent) => void) {
    const listener = (_event: unknown, payload: IdeEvent) => handler(payload);
    ipcRenderer.on("ide:event", listener);
    return () => {
      ipcRenderer.off("ide:event", listener);
    };
  },
};

contextBridge.exposeInMainWorld("ide", api);
