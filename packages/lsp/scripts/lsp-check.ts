/**
 * Сквозная проверка JDT LS на реальном проекте.
 *
 * Запуск: node scripts-dist/scripts/lsp-check.js <projectDir> <javaHome>
 *
 * Проверяет то, ради чего затевалась Фаза 0: после Gradle-импорта сервер
 * подсказывает поля Minecraft. Если скрипт проходит — редактор с
 * автодополнением по игре работает.
 *
 * Порядок проверок важен: сначала переход к определению, потом
 * подсказки, и только потом намеренно неверный код. Проба подсказок
 * оставляет Scratch с незаконченным выражением, а на такой код jdtls
 * отвечает на переход «не найдено» — пока идёт пересборка проекта.
 *
 * Проверка идёт по префиксу, а не по запросу сразу после точки.
 * Так пишет человек, и только так проверка не обходится первыми
 * 50 предложениями в алфавитном порядке: без префикса jdtls честно
 * отдаёт ACACIA_* — и ничего не сломалось.
 */
import { dirname, join } from "node:path";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import {
  JavaLanguageServer,
  uriForPath,
  type CompletionItem,
  type Diagnostic,
} from "@mc-ide/lsp";

const [projectDir, javaHome] = process.argv.slice(2);
if (!projectDir || !javaHome) {
  console.error("Нужны аргументы: <projectDir> <javaHome>");
  process.exit(2);
}

const log = (message: string) => console.log(message);

/**
 * Провал проверки с кодом выхода.
 *
 * Именно исключение, а не process.exit: выход из процесса не выполняет
 * finally. Из-за этого после любого неудачного прогона в проекте оставался
 * Scratch.java, а jdtls убивался без shutdown — и при следующем запуске
 * сервер писал, что рабочая область закрылась с несохранёнными
 * изменениями, и разбирал проект заново.
 */
class CheckFailure extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = "CheckFailure";
  }
}

function fail(code: number, message: string): never {
  throw new CheckFailure(code, message);
}

/**
 * Ожидание с пределом по времени.
 *
 * Отклонение приходит обычным исключением: если таймер сам вызовет
 * process.exit, обойдётся finally.
 */
function withTimeout(work: Promise<void>, ms: number, code: number, message: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new CheckFailure(code, message)), ms);
    work.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Повторяет попытку, пока та возвращает «не нашёл».
 *
 * jdtls строит рабочую копию файла не мгновенно после didOpen: запрос
 * сразу после открытия честно возвращает null, следующий уже отвечает.
 * Проверка на этом падала — и падала бы всякая навигация, случившаяся
 * раньше, чем достроился индекс файла.
 */
async function withRetries<T>(
  attempt: () => Promise<T | null>,
  what: string,
): Promise<T | null> {
  const delays = [500, 1500, 4000];
  for (let i = 0; ; i += 1) {
    const result = await attempt();
    if (result) return result;
    if (i >= delays.length) return null;
    const delay = delays[i]!;
    log(`  ${what}: пусто, ждём ${delay} мс и пробуем снова (попытка ${i + 2})`);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

const scratchPath = join(
  projectDir, "src", "main", "java", "com", "example", "testmod", "Scratch.java",
);
const scratchUri = uriForPath(scratchPath);

/** Отступ перед выражением: табуляция на уровне тела метода. */
const PREFIX = "\t\t";
/** Индекс строки с выражением внутри метода. */
const EXPRESSION_LINE = 4;

function sourceWith(expression: string): string {
  return [
    "package com.example.testmod;",
    "",
    "public class Scratch {",
    "\tvoid probe() {",
    `${PREFIX}${expression}`,
    "\t}",
    "}",
    "",
  ].join("\n");
}

let version = 1;

/**
 * Запрашивает подсказки в конце строки с выражением.
 *
 * Позиция считается из собранного текста, а не задаётся числом:
 * так её нельзя рассинхронизировать с содержимым файла.
 */
async function probeAtEndOfExpression(
  server: JavaLanguageServer,
  expression: string,
): Promise<CompletionItem[]> {
  const source = sourceWith(expression);
  version += 1;
  await server.changeDocument(scratchUri, version, source);
  return await server.completion(scratchUri, {
    line: EXPRESSION_LINE,
    character: PREFIX.length + expression.length,
  });
}

function show(items: CompletionItem[], limit = 6): void {
  for (const item of items.slice(0, limit)) {
    console.log(`  ${item.label.padEnd(26)} ${item.kind.padEnd(10)} ${item.detail ?? ""}`);
  }
}

/**
 * Печатает весь список имён и объясняет, чего в нём нет.
 * Префиксный запрос даёт десятки элементов, а не тысячи, поэтому
 * при неудаче полезно видеть их все, а не первые восемь.
 */
function dumpNames(items: CompletionItem[], missing: string[]): void {
  const labels = new Set(items.map((item) => item.label));
  console.log(`  всего имён: ${labels.size}`);
  console.log(`  ${[...labels].sort().join(", ")}`);
  for (const name of missing) {
    const near = [...labels].filter((label) => label.startsWith(name.slice(0, 2)));
    console.log(`  нет ${name}; похожие: ${near.join(", ") || "—"}`);
  }
}

await mkdir(dirname(scratchPath), { recursive: true });
const initial = sourceWith("net.minecraft.world.level.block.Blocks.");
await writeFile(scratchPath, initial, "utf8");

const server = new JavaLanguageServer();
server.on("log", (line: string) => log(`[jdtls] ${line}`));
server.on("state", (state) => log(`[state] ${state}`));
server.on("progress", (p) =>
  log(`[${p.percent ?? "?"}%] ${p.title}${p.message ? `: ${p.message}` : ""}`),
);

// События не хранят историю, поэтому накапливаем сами: иначе проверка
// поймала бы только те ошибки, что успели прийти после подписки.
// Ключ — ровно тот URI, каким файл открывался. Никакого приведения:
// если сервер ответит своим написанием пути, редактор не найдёт файл
// по ключу и не покажет ни одной волнистой линии, и проверка обязана
// это ловить, а не подстраиваться.
const diagnostics = new Map<string, Diagnostic[]>();
let diagnosticsTotal = 0;
server.on("diagnostics", (uri, items) => {
  diagnosticsTotal += 1;
  diagnostics.set(uri, items);
});

/**
 * Ждёт, пока в файле появится хоть одна ошибка, и возвращает их.
 *
 * Берётся файл самого проекта, а не Scratch: волнистые линии нужны там,
 * где человек пишет, и важно, что этот файл открыт через didOpen —
 * ровно так его открывает редактор.
 */
async function waitForErrors(uri: string, ms = 20_000): Promise<Diagnostic[]> {
  const until = Date.now() + ms;
  for (;;) {
    const errors = (diagnostics.get(uri) ?? []).filter((item) => item.severity === "error");
    if (errors.length > 0) return errors;
    if (Date.now() >= until) {
      log(`  ошибок не дождались, всего сообщений: ${diagnosticsTotal}`);
      log(`  ждали: ${uri}`);
      for (const [key, items] of diagnostics) {
        log(
          `  пришло: ${key} — ${items.length} замечаний, ` +
            `из них ошибок ${items.filter((item) => item.severity === "error").length}`,
        );
      }
      return [];
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Ждёт, пока ошибки в файле исчезнут. */
async function waitForClean(uri: string, ms = 20_000): Promise<boolean> {
  const until = Date.now() + ms;
  for (;;) {
    const errors = (diagnostics.get(uri) ?? []).filter((item) => item.severity === "error");
    if (errors.length === 0) return true;
    if (Date.now() >= until) {
      log(`  ошибки не исчезли, их ${errors.length}`);
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const ready = new Promise<void>((resolve) => {
  server.on("state", (state) => {
    if (state === "ready") resolve();
  });
});

let exitCode = 0;

try {
  log("Запускаем JDT LS...");
  await server.start({ projectDir, javaHome });

  log("Ждём завершения Gradle-импорта (первый раз это минуты)...");
  await withTimeout(ready, 30 * 60 * 1000, 3, "Gradle-импорт не завершился");
  log("Gradle-импорт завершён.");

  await server.openDocument(scratchUri, "java", initial);
  await new Promise((resolve) => setTimeout(resolve, 3000));

  // --- 1. Переход к определению -------------------------------------------
  // Проверяется на собственном поле проекта: LOGGER объявлен в TestMod,
  // и ответ однозначен. Класс Minecraft здесь не годится — у него либо
  // обфускация, либо внешние исходники, которых может не оказаться.
  // Запрос же на объявлении класса (на самом имени) бесполезен: там
  // искать нечего, и многие серверы честно отвечают «не найдено».
  //
  // Выражение дописывается до конца, а не остаётся с точкой: после
  // незаконченного кода jdtls ставит проект на пересборку и до её конца
  // честно отвечает на переход «не найдено» — сколько ни жди.
  const ownPath = join(
    projectDir, "src", "main", "java", "com", "example", "testmod", "TestMod.java",
  );
  const ownUri = uriForPath(ownPath);
  const ownSource = await readFile(ownPath, "utf8");
  // Файл обязательно открывается: jdtls отвечает на переход только по
  // открытым документам, и по закрытому честно возвращает null. Так же
  // поступает редактор — вкладка открыта до нажатия Ctrl+клик.
  await server.openDocument(ownUri, "java", ownSource);
  const ownLines = ownSource.split("\n");
  const useLine = ownLines.findIndex((line) => line.includes("LOGGER.info"));
  const declLine = ownLines.findIndex((line) => line.includes("LOGGER ="));
  if (useLine < 0 || declLine < 0) {
    fail(8, "в TestMod.java нет пары «объявление LOGGER» и «использование LOGGER»");
  }

  // Полностью уточнённое имя: в Scratch нет импортов, а без них
  // jdtls не свяжет даже короткое Blocks ни с чем.
  const reference =
    "TestMod.LOGGER.info(net.minecraft.world.level.block.Blocks.STONE.toString())";
  version += 1;
  await server.changeDocument(scratchUri, version, sourceWith(reference));

  // Три зонда подряд, а не один: так видно, что именно jdtls умеет искать.
  // Обязателен первый — переход внутри файла, который лежит на диске,
  // ровно так работает редактор. Остальные — для диагностики.
  const probes: Array<{ what: string; uri: string; line: number; character: number }> = [
    {
      what: "LOGGER в TestMod.java на диске",
      uri: ownUri,
      line: useLine,
      character: ownLines[useLine]!.indexOf("LOGGER") + 2,
    },
    {
      what: "LOGGER в Scratch (этого файла на диске нет)",
      uri: scratchUri,
      line: EXPRESSION_LINE,
      character: PREFIX.length + reference.indexOf("LOGGER") + 2,
    },
    {
      // Minecraft приходит классом без исходников, и перехода здесь
      // обычно нет. Оставлено ради диагностики: если начнёт находить
      // значит к classpath подключились исходники.
      what: "STONE из класса Minecraft (исходников нет — обычно не находится)",
      uri: scratchUri,
      line: EXPRESSION_LINE,
      character: PREFIX.length + reference.indexOf("STONE") + 2,
    },
  ];
  type Hit = { uri: string; line: number; column: number } | null;
  const hits: Hit[] = [];
  for (const probe of probes) {
    const hit = await withRetries(
      () => server.definition(probe.uri, { line: probe.line, character: probe.character }),
      probe.what,
    );
    log(`  ${hit ? `строка ${hit.line + 1} в ${hit.uri}` : "не найдено"} — ${probe.what}`);
    hits.push(hit);
  }

  const first = hits[0];
  if (!first || first.uri !== uriForPath(ownPath)) {
    fail(
      8,
      `переход к определению поля LOGGER не сработал: ` +
        (first ? `привёл на ${first.uri}` : "ничего не нашёл"),
    );
  }
  log(`\nПереход к определению: строка ${first.line + 1} (ожидалась ${declLine + 1})`);
  if (first.line !== declLine) {
    fail(8, `переход привёл на строку ${first.line + 1}, а объявление на ${declLine + 1}`);
  }
  // --- 2. Полный список полей Blocks -------------------------------------
  // Показывает, что classpath Minecraft подхватился целиком: имена
  // приходят из самого класса Blocks, а не из заглушек JDK.
  const all = await probeAtEndOfExpression(
    server, "net.minecraft.world.level.block.Blocks.",
  );
  // jdtls оформляет detail как «Blocks.ИМЯ : Block», то есть класс поля
  // известен серверу только если classpath Minecraft действительно подхватился.
  const asBlock = all.filter((item) => /:\s*Block$/.test(item.detail ?? ""));
  log(`\nВсе поля Blocks: ${all.length}, из них типа Block: ${asBlock.length}`);
  show(all, 5);
  if (asBlock.length < 100) {
    fail(5, `в списке всего ${asBlock.length} полей типа Block — classpath Minecraft не подхватился`);
  }

  //     Подсказка по префиксу -------------------------------------------
  // Проверяется ровно то, что делает человек: напечатал префикс,
  // увидел поле, нажал Enter. Подпись jdtls «STONE : Block» для этого
  // годится только как подпись — вставлять её нельзя, поэтому
  // проверка смотрит и на вставляемый текст тоже.
  const stone = await probeAtEndOfExpression(
    server, "net.minecraft.world.level.block.Blocks.ST",
  );
  log(`\nПо префиксу «Blocks.ST»: ${stone.length}`);
  show(stone, 8);

  const stoneItem = stone.find((item) => item.label === "STONE");
  if (!stoneItem) {
    dumpNames(stone, ["STONE"]);
    fail(6, "по префиксу Blocks.ST нет STONE");
  }
  log(`  вставится: ${stoneItem.insertText}`);
  if (stoneItem.insertText !== "STONE") {
    fail(6, `вставится «${stoneItem.insertText}», а не «STONE» — в коде появится мусор`);
  }
  if (stone.some((item) => item.label.includes(" : "))) {
    fail(6, "в подписи остался тип: «ИМЯ : Тип» попадёт в код");
  }
  if (stone.some((item) => item.filterText !== item.label)) {
    fail(6, "filterText расходится с label — фильтр будет искать по подписи");
  }
  const oak = await probeAtEndOfExpression(
    server, "net.minecraft.world.level.block.Blocks.OAK_LO",
  );
  log(`\nПо префиксу «Blocks.OAK_LO»: ${oak.length}`);
  show(oak, 6);
  if (!oak.some((item) => item.label === "OAK_LOG")) {
    dumpNames(oak, ["OAK_LOG"]);
    fail(7, "по префиксу Blocks.OAK_LO нет OAK_LOG");
  }

  // --- 3. Ошибки видны ----------------------------------------------------
  // Критерий готовности Фазы 0 обещает не только подсказки, но и видимые
  // ошибки: без них редактор выглядит рабочим и молча пропускает опечатки.
  // Ломается тип поля — самая обычная опечатка, а не синтаксис.
  // Файл после проверки возвращается как был: он всё-таки лежит в
  // рабочем каталоге, и следующий прогон должен видеть исходный текст.
  const broken = ownSource.replace(
    "public static final String MOD_ID",
    "public static final int MOD_ID",
  );
  if (broken === ownSource) {
    fail(9, "в TestMod.java не нашлось объявление MOD_ID, ломать нечего");
  }
  log("\nВносим заведомую ошибку в TestMod.java...");
  version += 1;
  await server.changeDocument(ownUri, version, broken);
  const errors = await waitForErrors(ownUri);
  if (errors.length === 0) {
    fail(9, "jdtls не сообщил об ошибке в заведомо неверном коде");
  }
  log(`  ошибок: ${errors.length}`);
  for (const item of errors.slice(0, 3)) {
    log(`    строка ${item.line}: ${item.message}`);
  }

  // Возврат файла и сохранение. Это проходит канал didSave, который
  // редактор отправляет по Ctrl+S, и заодно проверяет, что волнистые
  // линии уходят: застывшие метки после исправления — такой же
  // дефект, как их отсутствие.
  log("\nВозвращаем файл и сохраняем...");
  version += 1;
  await server.changeDocument(ownUri, version, ownSource);
  server.saveDocument(ownUri, ownSource);
  if (!(await waitForClean(ownUri))) {
    fail(9, "после возврата файла ошибки не исчезли");
  }
  log("  ошибок нет, файл вернулся в исходный вид");

  console.log("\nУСПЕХ: подсказки по Minecraft работают, ошибки видны.");

} catch (error) {
  exitCode = error instanceof CheckFailure ? error.code : 9;
  console.error(`\nПРОВАЛ: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await server.stop();
  await rm(scratchPath, { force: true });
}

// Выход после finally: иначе уборка снова осталась бы невыполненной.
process.exit(exitCode);