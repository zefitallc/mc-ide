/**
 * Панель «Файлы проекта»: дерево и поиск по проекту.
 *
 * Поле поиска и кнопка живут прямо в заголовке панели, а результаты
 * занимают её целиком: иначе дерево и выдача конкурировали бы за
 * одно и то же место, а совпадение в файле — это всё-таки не файл.
 *
 * Ищется и по именам файлов, и по строкам внутри них. Совпадение по
 * содержимому — самое полезное: ради него поиск и делается, а имя
 * файла пользователь обычно и так видит в дереве.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useIdeStore } from "../store.js";
import { ProjectTree } from "./ProjectTree.js";
import { SearchHit } from "./SearchHit.js";
import type { SearchFileHit, SearchLineHit, SearchResult } from "../../shared/api.js";

/** Активное совпадение поиска в том виде, в каком его хранит Zustand. */
type ActiveMatch = { path: string; line: number; column: number; length: number } | null;

export function ProjectFiles() {
  const search = useIdeStore((state) => state.search);
  const setSearchQuery = useIdeStore((state) => state.setSearchQuery);
  const runSearch = useIdeStore((state) => state.runSearch);
  const clearSearch = useIdeStore((state) => state.clearSearch);
  const goToMatch = useIdeStore((state) => state.goToMatch);
  const [draft, setDraft] = useState(search.query);
  const inputRef = useRef<HTMLInputElement>(null);

  // Поле — единственное место, где запрос живёт до нажатия Enter:
  // держать его в хранилище значило бы перерисовывать дерево на
  // каждый введённый символ.
  useEffect(() => {
    setDraft(search.query);
  }, [search.query]);

  // Ctrl+Shift+F переводит фокус в строку поиска — как в остальных
  // редакторах, и не требует тянуться мышью к узкой панели.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== "f" || !(event.ctrlKey || event.metaKey) || event.shiftKey) {
        return;
      }
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const submit = () => {
    setSearchQuery(draft);
    void runSearch();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape") {
      // Escape снимает выдачу и убирает фокус с поля: иначе он
      // остался бы в поле, и следующий Ctrl+F выделил бы не то.
      clearSearch();
      setDraft("");
      inputRef.current?.blur();
    }
  };

  const active = search.active;
  const searching = search.result !== null;

  return (
    <div className="sidebar">
      <div className="sidebar-header">
        <h3>Файлы проекта</h3>
        <SidebarActions />
      </div>

      <div className="search-bar">
        <input
          ref={inputRef}
          value={draft}
          placeholder="Поиск по проекту: файлы и строки"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          title="Ctrl+Shift+F — к строке поиска. Enter — найти, Escape — очистить"
        />
        <button onClick={submit} disabled={draft.trim() === "" || search.busy} title="Найти">
          {search.busy ? "…" : "🔍"}
        </button>
        {searching && (
          <button onClick={clearSearch} title="Закрыть результаты поиска">
            ✕
          </button>
        )}
      </div>

      {searching ? (
        <SearchResults
          result={search.result!}
          active={active}
          query={search.query.trim()}
          onOpen={goToMatch}
        />
      ) : (
        <ProjectTree />
      )}
    </div>
  );
}

/** Кнопки создания файла и папки: вынесены, чтобы не путать с поиском. */
function SidebarActions() {
  const createHere = useIdeStore((state) => state.createHere);
  return (
    <div className="sidebar-actions">
      <button title="Новый файл" onClick={() => void createHere("file")}>
        ＋
      </button>
      <button title="Новая папка" onClick={() => void createHere("dir")}>
        📁＋
      </button>
    </div>
  );
}

function SearchResults({
  result,
  active,
  query,
  onOpen,
}: {
  result: SearchResult;
  active: ActiveMatch;
  query: string;
  onOpen: (path: string, line: number, column: number) => Promise<void>;
}) {
  if (result.files.length === 0) {
    return (
      <div className="search-empty">
        {result.scanned === 0
          ? "Нечего искать: проект пуст."
          : `Ничего не найдено. Проверено файлов: ${result.scanned}.`}
      </div>
    );
  }

  const totalLines = result.files.reduce((sum, file) => sum + file.lines.length, 0);

  return (
    <div className="search-results">
      <div className="search-summary">
        {result.files.length} файл(ов)
        {totalLines > 0 ? `, строк: ${totalLines}` : ", совпадений только в именах"}
        {result.truncated ? " — показаны не все, уточните запрос" : ""}
      </div>
      {result.files.map((file) => (
        <FileResult key={file.path} file={file} active={active} query={query} onOpen={onOpen} />
      ))}
    </div>
  );
}

function FileResult({
  file,
  active,
  query,
  onOpen,
}: {
  file: SearchFileHit;
  active: ActiveMatch;
  query: string;
  onOpen: (path: string, line: number, column: number) => Promise<void>;
}) {
  const isActiveFile = active?.path === file.path;
  return (
    <div className={isActiveFile ? "search-file active" : "search-file"}>
      <div className="search-file-name" title={file.relativePath}>
        {file.nameMatch ? (
          // Имя файла подсвечивается по той же находке, что и строки:
          // иначе совпадение «по имени» было бы видно только по цвету
          // подчёркивания, а не по самому совпавшему куску текста.
          <SearchHit
            text={file.relativePath}
            columns={nameColumns(file.relativePath, query)}
            query={query}
          />
        ) : (
          file.relativePath
        )}
      </div>
      {file.lines.map((line) => (
        <LineResult
          key={line.line}
          file={file}
          line={line}
          query={query}
          active={isActiveFile && active?.line === line.line}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}

/**
 * Позиции запроса в имени файла.
 *
 * Считаются здесь, а не в главном процессе: имя файла целиком
 * помещается в одну строку выдачи, а IPC ради подсветки одного слова
 * задерживал бы открытие результата.
 */
function nameColumns(name: string, query: string): number[] {
  if (query === "") return [];
  const haystack = name.toLowerCase();
  const needle = query.toLowerCase();
  const result: number[] = [];
  let from = 0;
  while (result.length < 20) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    result.push(at);
    from = at + needle.length;
  }
  return result;
}

function LineResult({
  file,
  line,
  query,
  active,
  onOpen,
}: {
  file: SearchFileHit;
  line: SearchLineHit;
  query: string;
  active: boolean;
  onOpen: (path: string, line: number, column: number) => Promise<void>;
}) {
  // Активная строка подсвечивается отдельно от найденных: это тот
  // самый объект, на который смотрит пользователь прямо сейчас.
  const first = line.columns[0] ?? 0;
  return (
    <div
      className={active ? "search-line active" : "search-line"}
      onClick={() => void onOpen(file.path, line.line, first)}
      title={`${file.relativePath}:${line.line}`}
    >
      <span className="search-line-no">{line.line}</span>
      <span className="search-line-text">
        <SearchHit text={line.text} columns={line.columns} query={query} />
      </span>
    </div>
  );
}