/**
 * Типобезопасная обёртка над мостом preload.
 *
 * Единственное место в интерфейсе, которое знает про Result-обёртку.
 * Дальше компоненты получают либо значение, либо текст ошибки —
 * и не занимаются разбором результата вызова.
 *
 * Тип результата выводится из названия канала, поэтому вызывающий
 * код нигде не дублирует сигнатуры: поменяли обработчик в главном
 * процессе — пересобрался только он, интерфейс увидит новое сам.
 */
import type { IpcChannels, IdeApi } from "../../shared/api.js";

declare global {
  interface Window {
    ide: IdeApi;
  }
}

const bridge = window.ide;

if (!bridge) {
  throw new Error("Мост к главному процессу недоступен. Приложение запущено вне Electron.");
}

export class BridgeError extends Error {}

/**
 * Вызов главного процесса.
 *
 * Для каналов без полезной нагрузки аргумент можно опустить:
 * тип определяет, обязателен он или нет.
 *
 * Бросает BridgeError с текстом, который можно показать пользователю
 * как есть — главный процесс уже превратил исключение в строку.
 */
export async function call<K extends keyof IpcChannels>(
  channel: K,
  ...args: any[]
): Promise<any> {
  const result: any = await (bridge.invoke as any)(channel, args[0]);

  if (!result?.ok) {
    throw new BridgeError(result?.error ?? "Ошибка IPC");
  }
  return result.value;
}

export function onIdeEvent(handler: Parameters<IdeApi["onEvent"]>[0]): () => void {
  return bridge.onEvent(handler);
}