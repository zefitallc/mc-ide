/**
 * Проверка, что игра действительно запускается.
 *
 * Запуск: node scripts-dist/scripts/run-client-check.js <projectDir>
 *
 * Отдельная проверка не потому, что `runClient` важнее сборки, а потому,
 * что ломается он иначе. Мод может собраться, пройти все проверки и при
 * этом отвергнуться загрузчиком при запуске: так выглядел диапазон версий
 * в fabric.mod.json — «требуется [26.1,27), а доступна 26.1», хотя диапазон
 * был верный на вид. Единственный способ это заметить — запустить игру.
 *
 * Игра сама не выходит, поэтому скрипт смотрит на вывод Gradle и после
 * первого признака запуска снимает процесс. JVM берётся из project.json
 * того же проекта: проверяется ровно то значение, которым IDE запускает
 * сборку, а не то, что оказалось в переменных окружения.
 *
 * Коды выхода: 2 — нет аргумента, 4 — игра не дошла до старта,
 * 5 — превышено время, код Gradle — если он упал сам.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readManifest } from "@mc-ide/core";
import { runGradle } from "@mc-ide/generators";

/** Признаки того, что игра дошла до запуска, а не просто начала грузиться. */
const STARTED =
  /Environment: Environment\[|Loaded \d+ recipes|Starting up SoundEngine|OpenAL initialized|Sound engine started/i;

/** Сколько ждать. Первый запуск качает ассеты и занимает минуты. */
const LIMIT_MS = 25 * 60 * 1000;

/**
 * Сколько вывода Gradle держим на случай падения.
 *
 * Журнал игры обрывается на последней записанной строке и объяснений не
 * даёт: JVM умирает до того, как допишет. Причина — в выводе Gradle, и
 * без него сообщение «Gradle завершился с кодом 1» не значит ничего.
 */
const KEEP = 16_000;

const requested = process.argv[2];
if (!requested) {
  console.error("Нужен аргумент: <projectDir>");
  process.exit(2);
}
// Отдельная переменная: сужение по requested внутрь функции не переносится,
// а проект нужен и в помощнике чтения журнала.
const projectDir: string = requested;

const log = (message: string) => console.log(message);

/** Хвост игрового журнала: игра пишет туда сама, минуя вывод Gradle. */
async function gameLogTail(): Promise<string> {
  try {
    const text = await readFile(join(projectDir, "run", "logs", "latest.log"), "utf8");
    return text.slice(-1500);
  } catch {
    return "";
  }
}

const manifest = await readManifest(projectDir);
// Запуск игры — удел модов: у датапака нет ни Gradle, ни runClient,
// а у плагина Gradle есть, но runClient — нет. Сужение через `in`,
// а не приведение: объединение тулчейнов честно говорит, что у
// датапака этих полей нет.
if (
  !("gradleRuntimeJava" in manifest.toolchain) ||
  !("gameVersion" in manifest.toolchain)
) {
  console.error(
    `Проект ${manifest.loader} — запуск игры для него неприменим: ` +
      `ни Gradle, ни задачи runClient у него нет.`,
  );
  process.exit(2);
}
if (manifest.loader !== "fabric" && manifest.loader !== "neoforge") {
  console.error(
    `Проект ${manifest.loader} — это не мод: задачи runClient у серверного плагина нет.`,
  );
  process.exit(2);
}
log(
  `Запускаем ${manifest.loader} ${manifest.toolchain.gameVersion} ` +
    `на JVM ${manifest.toolchain.gradleRuntimeJava}...`,
);

let started = false;
let tail = "";
let firstProblem = "";

const run = await runGradle({
  projectDir,
  task: "runClient",
  runtimeJava: manifest.toolchain.gradleRuntimeJava,
  onOutput: (chunk) => {
    tail = (tail + chunk).slice(-KEEP);
    if (!firstProblem && /Mixin apply failed|Exception|ERROR|Could not find/i.test(tail)) {
      for (const line of tail.split(/\r?\n/)) {
        if (/Mixin apply failed|Exception|ERROR|Could not find/i.test(line)) {
          firstProblem = line.trim().slice(0, 160);
          break;
        }
      }
    }
    if (!started && STARTED.test(tail)) {
      started = true;
      log(`признак запуска: ${(tail.match(STARTED) ?? [""])[0]}`);
      // Игра не выйдет сама, а иначе проверка отличала бы рабочий проект
      // от сломанного только по терпению.
      run.stop();
    }
  },
});

const timer = setTimeout(() => {
  log("\nПРЕВЫШЕНО ВРЕМЯ: игра так и не сообщила о старте.");
  void gameLogTail().then((gameLog) => {
    log((tail + gameLog).slice(-1200));
    run.stop();
  });
}, LIMIT_MS);

const code = await run.finished;
clearTimeout(timer);

if (started) {
  log("ОК: игра дошла до старта.");
  process.exit(0);
}

log(`\nGradle завершился с кодом ${code}`);
if (firstProblem) log(`первая ошибка: ${firstProblem}`);
log("\n=== вывод Gradle (хвост) ===");
process.stdout.write(tail);
const gameLog = await gameLogTail();
if (gameLog) log(`\nжурнал игры:\n${gameLog}`);
log("\nпризнак запуска так и не появился");
process.exit(code === 0 ? 4 : code);
