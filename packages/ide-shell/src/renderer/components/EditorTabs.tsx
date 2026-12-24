/**
 * Вкладки открытых файлов.
 *
 * Порядок вкладок можно менять перетаскиванием: это чисто внешнее
 * состояние, файлы на диске не переименовываются. Перетаскивание
 * файлов по дереву — отдельная история (ProjectTree).
 */
import { useState } from "react";
import { useIdeStore } from "../store.js";

export function EditorTabs() {
  const files = useIdeStore((state) => state.files);
  const activeFile = useIdeStore((state) => state.activeFile);
  const setActiveFile = useIdeStore((state) => state.setActiveFile);
  const saveFile = useIdeStore((state) => state.saveFile);
  const closeFile = useIdeStore((state) => state.closeFile);
  const reorderFiles = useIdeStore((state) => state.reorderFiles);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  if (files.length === 0) {
    return <div className="tabs" />;
  }

  const resetDrag = () => {
    setDragging(null);
    setDropTarget(null);
  };

  return (
    <div className="tabs">
      {files.map((file) => (
        <div
          key={file.path}
          className={[
            "tab",
            file.path === activeFile ? "active" : "",
            file.path === dragging ? "dragging" : "",
            file.path === dropTarget ? "drop-target" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          draggable
          onClick={() => setActiveFile(file.path)}
          onAuxClick={(event) => {
            // Средняя кнопка мыши закрывает вкладку — привычно по браузерам
            if (event.button === 1) {
              event.preventDefault();
              closeFile(file.path);
            }
          }}
          title={`${file.path}\nПеретащите, чтобы изменить порядок вкладок`}
          onDragStart={(event) => {
            setDragging(file.path);
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", file.path);
            event.dataTransfer.setData("application/x-mc-ide-tab", file.path);
          }}
          onDragOver={(event) => {
            if (!dragging || dragging === file.path) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDropTarget(file.path);
          }}
          onDragLeave={() => {
            if (dropTarget === file.path) setDropTarget(null);
          }}
          onDrop={(event) => {
            event.preventDefault();
            const from =
              dragging ??
              event.dataTransfer.getData("application/x-mc-ide-tab") ??
              event.dataTransfer.getData("text/plain");
            if (from && from !== file.path) reorderFiles(from, file.path);
            resetDrag();
          }}
          onDragEnd={resetDrag}
        >
          <span>{file.relativePath.split("\\").pop() ?? file.relativePath}</span>
          {file.dirty ? (
            <span
              className="dirty"
              title="Есть несохранённые изменения"
              onClick={(event) => {
                event.stopPropagation();
                void saveFile(file.path);
              }}
            >
              ●
            </span>
          ) : null}
          <span
            className="close"
            title="Закрыть"
            onClick={(event) => {
              event.stopPropagation();
              closeFile(file.path);
            }}
          >
            ✕
          </span>
        </div>
      ))}
    </div>
  );
}
