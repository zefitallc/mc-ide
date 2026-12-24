/**
 * Подсветка совпадения внутри строки поиска.
 *
 * Отдельный компонент, а не разметка внутри строки дерева: правило
 * «совпадение» появляется в трёх местах — в имени файла, в тексте
 * найденной строки и в заголовке результата, — и разметка в каждом
 * месте была бы тремя копиями одного и того же расчёта колонок.
 */
export function SearchHit({
  text,
  columns,
  query,
}: {
  text: string;
  /** Позиции совпадений в строке, с нуля. */
  columns: number[];
  /** Длина запроса — нужна, чтобы знать, где совпадение кончается. */
  query: string;
}) {
  if (query === "" || columns.length === 0) {
    return <>{text}</>;
  }

  // Совпадения в строке не пересекаются: индексы отсортированы по
  // возрастанию, а каждый следующий начинается за предыдущим. Порядок
  // сохраняется на всякий случай — порядок приходит из главного
  // процесса, а не из строкового поиска в браузере.
  const ordered = [...columns].sort((a, b) => a - b);
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  ordered.forEach((column, index) => {
    const end = column + query.length;
    if (column < cursor || column < 0 || end > text.length) {
      return;
    }
    if (column > cursor) {
      parts.push(text.slice(cursor, column));
    }
    parts.push(
      <mark className="search-mark" key={`${column}-${index}`}>
        {text.slice(column, end)}
      </mark>,
    );
    cursor = end;
  });
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return <>{parts}</>;
}