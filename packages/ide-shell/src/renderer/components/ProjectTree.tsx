/**
 * Дерево файлов проекта.
 *
 * Каталоги подгружаются по требованию: полный обход проекта после
 * сборки даёт тысячи файлов в build/, которые всё равно скрыты.
 *
 * Правый клик по узлу открывает контекстное меню: создать файл или
 * папку, удалить. Создание — инлайновым полем ввода, как в проводнике:
 * модальное окно здесь только мешало бы набирать имя, не отрывая глаз
 * от того, куда именно попадёт файл.
 */
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { Fragment } from "react";
import { useIdeStore, type Creating, type TreeNode } from "../store.js";
import { joinPath, parentPath } from "../lib/uri.js";

type TreeContextValue = {
  creating: Creating | null;
  onContextMenu: (node: TreeNode, event: ReactMouseEvent) => void;
  dragging: string | null;
  dropDir: string | null;
  beginDrag: (path: string) => void;
  endDrag: () => void;
  overDir: (path: string) => void;
  leaveDir: (path: string) => void;
  dropOn: (targetDir: string, from?: string | null) => void;
};

const TreeContext = createContext<TreeContextValue | null>(null);

type ContextMenuState = {
  x: number;
  y: number;
  node: TreeNode;
};

export function ProjectTree() {
  const tree = useIdeStore((state) => state.tree);
  const projectDir = useIdeStore((state) => state.projectDir);
  // Состояние создания живёт в хранилище, а не в локальном useState:
  // контекстное меню и поле ввода — разные компоненты, и меню обязано
  // открывать поле в дереве. Единственный источник и есть хранилище.
  const creating = useIdeStore((state) => state.creating);
  const moveNode = useIdeStore((state) => state.moveNode);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropDir, setDropDir] = useState<string | null>(null);

  const onContextMenu = (node: TreeNode, event: ReactMouseEvent) => {
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, node });
  };

  const endDrag = () => {
    setDragging(null);
    setDropDir(null);
  };

  const dropOn = (targetDir: string, from?: string | null) => {
    const source = from ?? dragging;
    endDrag();
    if (source) void moveNode(source, targetDir);
  };

  // Меню закрывается по Escape и при потере фокуса окна. Клик вне меню
  // перехватывает подложка, поэтому здесь только клавиатура и фокус.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("blur", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  return (
    <TreeContext.Provider
      value={{
        creating,
        onContextMenu,
        dragging,
        dropDir,
        beginDrag: (path) => {
          setDragging(path);
          setDropDir(null);
        },
        endDrag,
        overDir: setDropDir,
        leaveDir: (path) => setDropDir((current) => (current === path ? null : current)),
        dropOn,
      }}
    >
      {/* Создание в корне проекта: у корня нет строки в дереве, поэтому
          поле ввода рисуется отдельно, над содержимым. Без этой строки
          кнопка «＋» в шапке выглядела бы как ничего не делающая. */}
      {creating && creating.parentPath === projectDir && (
        <InlineInput kind={creating.kind} parentPath={creating.parentPath} depth={0} />
      )}
      {dragging && (
        <div className="tree-drag-hint">Отпустите на папке, чтобы переместить</div>
      )}
      {tree.length === 0 ? (
        <div className="empty-hint">В проекте нет файлов.</div>
      ) : (
        tree.map((node) => <TreeEntry key={node.path} node={node} depth={0} />)
      )}
      {dragging && projectDir && (
        <div
          className={dropDir === projectDir ? "tree-root-drop active" : "tree-root-drop"}
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDropDir(projectDir);
          }}
          onDragLeave={() => setDropDir((current) => (current === projectDir ? null : current))}
          onDrop={(event) => {
            event.preventDefault();
            dropOn(
              projectDir,
              event.dataTransfer.getData("application/x-mc-ide-path") ||
                event.dataTransfer.getData("text/plain"),
            );
          }}
        >
          ↓ В корень проекта
        </div>
      )}
      {menu && <ContextMenu state={menu} onClose={() => setMenu(null)} />}
    </TreeContext.Provider>
  );
}

function TreeEntry({ node, depth }: { node: TreeNode; depth: number }) {
  const expanded = useIdeStore((state) => state.expanded);
  const selected = useIdeStore((state) => state.selected);
  const toggleDirectory = useIdeStore((state) => state.toggleDirectory);
  const selectFile = useIdeStore((state) => state.selectFile);
  const tree = useContext(TreeContext);

  const isOpen = expanded.has(node.path);
  const hasChildren = node.directory;
  const isDragging = tree?.dragging === node.path;
  const isDropTarget = tree?.dropDir === node.path && node.directory;

  const activate = () => {
    if (node.directory) {
      void toggleDirectory(node);
    } else {
      void selectFile(node.path);
    }
  };

  return (
    <>
      <div
        className={[
          "tree-node",
          selected === node.path ? "selected" : "",
          isDragging ? "dragging" : "",
          isDropTarget ? "drop-target" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={{ paddingLeft: 6 + depth * 12 }}
        draggable
        onClick={activate}
        onContextMenu={(event) => tree?.onContextMenu(node, event)}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("application/x-mc-ide-path", node.path);
          event.dataTransfer.setData("text/plain", node.path);
          tree?.beginDrag(node.path);
        }}
        onDragEnd={() => tree?.endDrag()}
        onDragOver={(event) => {
          // Принимаем только папки и только перетаскивание из дерева:
          // вкладка редактора тоже несёт text/plain, но её сюда класть
          // незачем, и путь вкладки мог бы случайно совпасть с файлом.
          if (!node.directory || !tree?.dragging) return;
          if (node.path === tree.dragging) return;
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = "move";
          tree.overDir(node.path);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          tree?.leaveDir(node.path);
        }}
        onDrop={(event) => {
          if (!node.directory) return;
          event.preventDefault();
          event.stopPropagation();
          tree?.dropOn(
            node.path,
            event.dataTransfer.getData("application/x-mc-ide-path") ||
              event.dataTransfer.getData("text/plain"),
          );
        }}
        title={
          node.directory
            ? `${node.path}\nПеретащите файл или папку сюда, чтобы переместить`
            : `${node.path}\nПеретащите на папку, чтобы переместить`
        }
      >
        <span className="twisty">{hasChildren ? (isOpen ? "▼" : "▶") : ""}</span>
        <span className="icon">{icon(node, isOpen)}</span>
        <span className="label">{node.name}</span>
      </div>
      {hasChildren &&
        isOpen &&
        (node.children ?? []).map((child) => (
          <Fragment key={child.path}>
            <TreeEntry node={child} depth={depth + 1} />
          </Fragment>
        ))}
      {tree?.creating?.parentPath === node.path && (
        <InlineInput kind={tree.creating.kind} parentPath={node.path} depth={depth + 1} />
      )}
    </>
  );
}

/** Поле ввода имени нового файла или папки прямо в дереве. */
function InlineInput({
  kind,
  parentPath,
  depth,
}: {
  kind: "file" | "dir";
  parentPath: string;
  depth: number;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const setCreating = useIdeStore((state) => state.setCreating);
  const createFile = useIdeStore((state) => state.createFile);
  const createDir = useIdeStore((state) => state.createDir);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const cancel = () => setCreating(null);

  const commit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      cancel();
      return;
    }
    // Те же ограничения, что у проводника Windows: иначе имя молча
    // превратилось бы в путь, и файл оказался бы не там, где ожидалось.
    if (/[\\/:*?"<>|]/.test(trimmed)) {
      setError("Нельзя использовать \\ / : * ? \" < > |");
      return;
    }
    const path = joinPath(parentPath, trimmed);
    setCreating(null);
    if (kind === "file") {
      await createFile(path);
    } else {
      await createDir(path);
    }
  };

  return (
    <>
      <div className="tree-node creating" style={{ paddingLeft: 6 + depth * 12 }}>
        <span className="twisty" />
        <span className="icon">{kind === "dir" ? "📁" : "📄"}</span>
        <input
          ref={inputRef}
          value={name}
          placeholder={kind === "dir" ? "Имя папки" : "Имя файла"}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commit();
            } else if (event.key === "Escape") {
              event.preventDefault();
              cancel();
            }
          }}
          onBlur={cancel}
        />
      </div>
      {error && <div className="creating-error">{error}</div>}
    </>
  );
}

function ContextMenu({ state, onClose }: { state: ContextMenuState; onClose: () => void }) {
  const setCreating = useIdeStore((store) => store.setCreating);
  const revealDirectory = useIdeStore((store) => store.revealDirectory);
  const remove = useIdeStore((store) => store.remove);
  const selectFile = useIdeStore((store) => store.selectFile);
  const projectDir = useIdeStore((store) => store.projectDir);

  const { node } = state;

  const startCreate = (kind: "file" | "dir") => {
    // Создаём в каталоге. Файл каталогом не является: readdir по его
    // пути упал бы, и поле ввода молча не появилось бы, — берём родителя.
    const dir = node.directory ? node.path : (parentPath(node.path) || projectDir);
    if (!dir) {
      onClose();
      return;
    }
    // Раскрываем каталог сразу, чтобы поле ввода появилось под ним,
    // а не в непонятном месте дерева.
    void revealDirectory(dir).then(() => {
      setCreating({ parentPath: dir, kind });
    });
    onClose();
  };

  const confirmDelete = () => {
    const label = node.directory
      ? `папку «${node.name}» и всё её содержимое`
      : `файл «${node.name}»`;
    if (window.confirm(`Удалить ${label}?`)) {
      void remove(node.path);
    }
    onClose();
  };

  // Меню не должно уезжать за край окна: позиция задаётся курсором,
  // а курсор может быть где угодно.
  const style = {
    left: Math.min(state.x, window.innerWidth - 190),
    top: Math.min(state.y, window.innerHeight - 150),
  };

  return (
    <>
      <div className="menu-backdrop" onClick={onClose} onContextMenu={onClose} />
      <div
        className="context-menu"
        style={style}
        onClick={(event) => event.stopPropagation()}
      >
        <button onClick={() => startCreate("file")}>Создать файл</button>
        <button onClick={() => startCreate("dir")}>Создать папку</button>
        <hr />
        {/* Открыть имеет смысл только файл: для папки selectFile упал бы
            на проверке «не текстовый». */}
        {!node.directory && <button onClick={() => selectFile(node.path)}>Открыть</button>}
        <button className="danger" onClick={confirmDelete}>
          Удалить
        </button>
      </div>
    </>
  );
}

/** Пиктограмма по расширению. Эмодзи вместо спрайта: файлов немного,
 *  а подключать ассеты ради двух значков невыгодно. */
function icon(node: TreeNode, isOpen: boolean): string {
  if (node.directory) return isOpen ? "📂" : "📁";
  if (node.name.endsWith(".java")) return "☕";
  if (node.name.endsWith(".kt") || node.name.endsWith(".kts")) return "🟣";
  if (node.name.endsWith(".json")) return "🧾";
  if (node.name.endsWith(".gradle")) return "🐘";
  if (node.name.endsWith(".properties")) return "⚙";
  if (node.name.endsWith(".png")) return "🖼";
  if (node.name.endsWith(".mcmeta")) return "🎨";
  return "📄";
}
