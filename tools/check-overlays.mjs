/**
 * Ловит прозрачные элементы, перекрывающие интерфейс.
 *
 * Запуск: node tools/check-overlays.mjs
 *
 * Случай, который стоил дня диагностики: `.editor-empty` — заглушка
 * «Выберите файл слева» — объявлена как `position: absolute; inset: 0`.
 * Если её родитель не позиционирован, `inset: 0` растягивает заглушку
 * на всё окно: она прозрачна, поэтому панель с деревом файлов выглядит
 * живой, но все клики по ней съедает заглушка. Ни TypeScript, ни сборка
 * такое не видят, а пользователь видит «панель не нажимается».
 *
 * Правило простое: элемент, растянутый по `inset`/`left+right+top+bottom`
 * и стоящий `position: absolute`, обязан объявлять `pointer-events: none`.
 * Всё, что должно ловить клики, — это `position: fixed` (подложки меню
 * и мастера), и правило их не касается.
 */
import { readFileSync } from "node:fs";

const CSS = "packages/ide-shell/src/renderer/index.css";

const css = readFileSync(CSS, "utf8");

/** Правила в виде «селектор { тело }», без вложенности. */
function rules(source) {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1].trim().replace(/\s+/g, " "),
    body: m[2],
    line: source.slice(0, m.index).split("\n").length,
  }));
}

/** Растянут ли блок по всем четырём сторонам. */
function isFullBleed(body) {
  const has = (prop) => new RegExp(`(?:^|;)\\s*${prop}\\s*:`, "i").test(body);
  if (has("inset") && /(?:-webkit-)?inset\s*:\s*0\b/i.test(body)) return true;
  // Каждый \s в регэкспе удваивается: внутри template literal одиночный
  // \s превратился бы в литеральную «s», и пробелы перестали бы ловиться.
  return ["left", "right", "top", "bottom"].every((side) =>
    new RegExp(`(?:^|;)\\s*${side}\\s*:\\s*0(?:px|%)?\\s*(?:;|$)`, "i").test(body),
  );
}

const problems = [];
let checked = 0;

for (const rule of rules(css)) {
  if (!/position\s*:\s*absolute/i.test(rule.body)) continue;
  if (!isFullBleed(rule.body)) continue;
  checked++;
  if (/pointer-events\s*:\s*none/i.test(rule.body)) continue;
  problems.push(
    `${CSS}:${rule.line} «${rule.selector}» растянут position: absolute ` +
      `без pointer-events: none — может перекрыть интерфейс (как .editor-empty)`,
  );
}

console.log(`полноэкранных position: absolute в ${CSS}: ${checked}`);

if (problems.length > 0) {
  console.error("");
  for (const problem of problems) console.error(`ПРОВАЛ: ${problem}`);
  process.exit(1);
}
console.log("ОК: ни один растянутый блок не перехватывает клики молча.");
