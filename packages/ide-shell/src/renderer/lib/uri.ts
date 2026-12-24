/**
 * Преобразование путей в URI и обратно.
 *
 * Отдельный модуль, потому что им пользуются и store, и мост языка,
 * а мост импортирует store: общее место рядом с обоими избавило бы
 * от циклического импорта между ними.
 *
 * Своя реализация вместо encodeURI: LSP требует процент-экранирования
 * кириллицы в пути, а encodeURI её не кодирует. Проект в папке с
 * русским именем иначе не подключается к серверу.
 */

/** Строит file:// URI из пути в файловой системе. */
export function lspUriFromPath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const withSlash = normalized.startsWith("/") ? normalized : "/" + normalized;
  const segments = withSlash
    .split("/")
    .map((segment) => encodeURIComponent(segment).replace(/%3A/gi, ":"));
  return "file://" + segments.join("/");
}

/**
 * Приводит URI к каноническому виду LSP.
 *
 * Monaco отдаёт букву диска строчной (`file:///c:/…`), а сервер
 * считает, что `file:///c:/…` и `file:///C:/…` — разные файлы,
 * и молча перестаёт присылать для них диагностику.
 */
export function normalizeLspUri(uri: string): string {
  return uri.replace(/^file:\/\/\/([a-z]):/, (_match, drive: string) =>
    `file:///${drive.toUpperCase()}:`,
  );
}

/** URI LSP → путь в файловой системе. */
export function pathFromLspUri(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\//, ""));
}

/**
 * Родительский каталог пути.
 *
 * Приложение — Windows-разделы с обратной косой, и все пути в дереве
 * приходят из главного процесса именно в этом виде.
 */
export function parentPath(path: string): string {
  const normalized = path.replace(/\//g, "\\");
  const index = normalized.lastIndexOf("\\");
  return index <= 0 ? "" : normalized.slice(0, index);
}

/** Соединяет каталог и имя файла или папки. */
export function joinPath(dir: string, name: string): string {
  return `${dir}\\${name}`;
}

/** Расширение в нижнем регистре, с точкой: ".png". Без расширения — "". */
export function fileExtension(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1);
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot).toLowerCase();
}