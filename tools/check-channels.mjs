/**
 * Сверяет каналы IPC с тем, что главный процесс действительно обрабатывает.
 *
 * Запуск: node tools/check-channels.mjs
 *
 * Типы гарантируют, что канал есть в контракте и что у него верная
 * форма запроса и ответа. Но они не гарантируют, что канал вообще
 * обрабатывается: забытый ipcMain.handle не даёт ошибки компиляции —
 * renderer просто ждёт ответа, которого не будет, и вызов повисает
 * навсегда без единого сообщения. Такую ошибку нельзя поймать
 * вручную, её стоит ловить автоматически.
 */
import { readFileSync } from "node:fs";

const API = "packages/ide-shell/src/shared/api.ts";
const MAIN = "packages/ide-shell/src/main/index.ts";
const PRELOAD = "packages/ide-shell/src/preload/index.ts";

const read = (file) => readFileSync(file, "utf8");

/**
 * Имена каналов из списка IPC_CHANNEL_NAMES.
 *
 * Берутся только из самого списка: в том же файле есть ключи типа
 * IpcChannels и названия событий IdeEvent, и если искать по всему
 * файлу, они попадут в сравнение вместе с каналами.
 */
function channelsFromContract(api) {
  const start = api.indexOf("IPC_CHANNEL_NAMES");
  if (start < 0) throw new Error(`В ${API} нет списка IPC_CHANNEL_NAMES`);
  const open = api.indexOf("[", start);
  const close = api.indexOf("];", open);
  if (open < 0 || close < 0) throw new Error("Список IPC_CHANNEL_NAMES не прочитан");
  return [...api.slice(open, close).matchAll(/"([a-zA-Z]+:[A-Za-z]+)"/g)].map((m) => m[1]);
}

/** Каналы, на которые зарегистрирован обработчик через handle(). */
function channelsFromMain(main) {
  return [...main.matchAll(/^\s*handle\("([a-zA-Z]+:[A-Za-z]+)"/gm)].map((m) => m[1]);
}

const api = read(API);
const contract = channelsFromContract(api);
const handled = channelsFromMain(read(MAIN));
const preload = read(PRELOAD);

const problems = [];
const report = (message) => problems.push(message);

// Список нужен один: иначе канал можно было бы объявить дважды и
// второй молча перекрыл бы первый при регистрации.
const duplicates = [...new Set(contract.filter((n, i) => contract.indexOf(n) !== i))];
if (duplicates.length > 0) {
  report(`дубликаты в контракте: ${duplicates.join(", ")}`);
}

for (const channel of contract) {
  if (!handled.includes(channel)) {
    report(`канал «${channel}» есть в контракте, но не обработан в main`);
  }
}
for (const channel of handled) {
  if (!contract.includes(channel)) {
    report(`канал «${channel}» обработан в main, но его нет в контракте`);
  }
}

// Белый список preload обязан выводиться из контракта. Выписанный
// руками список однажды разошёлся с контрактом, и канал открыт
// в preload, но закрыт в main.
if (!preload.includes("IPC_CHANNEL_NAMES")) {
  report("preload не берёт каналы из контракта IPC_CHANNEL_NAMES");
}

console.log(`каналов в контракте: ${contract.length}`);
console.log(`обработчиков в main:  ${handled.length}`);
console.log(`preload берёт список из контракта: ${preload.includes("IPC_CHANNEL_NAMES") ? "да" : "НЕТ"}`);

if (problems.length > 0) {
  console.error("");
  for (const problem of problems) console.error(`ПРОВАЛ: ${problem}`);
  process.exit(1);
}
console.log("ОК: каждый канал контракта обработан, лишних обработчиков нет.");