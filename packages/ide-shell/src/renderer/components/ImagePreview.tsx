/**
 * Просмотр картинок вместо редактора.
 *
 * Текстуры модов — маленькие пиксельные PNG: их показывают в реальном
 * масштабе без сглаживания, иначе 16×16 превращаются в кашу. Кнопка
 * «Редактировать» открывает пиксельный редактор; сохранение идёт через
 * fs:writeDataUrl, потому что PNG — бинарник, а не текст.
 */
import { useState } from "react";
import { useIdeStore } from "../store.js";
import { TextureEditor } from "./TextureEditor.js";

export function ImagePreview() {
  const files = useIdeStore((state) => state.files);
  const activeFile = useIdeStore((state) => state.activeFile);
  const saveImageDataUrl = useIdeStore((state) => state.saveImageDataUrl);
  const file = files.find((item) => item.path === activeFile);
  const [editing, setEditing] = useState(false);
  if (!file) return null;

  if (editing) {
    return (
      <div className="image-preview editable">
        <TextureEditor
          initialDataUrl={file.text}
          saveLabel="Сохранить в файл"
          onSave={(dataUrl) => {
            void saveImageDataUrl(file.path, dataUrl).then((ok) => {
              if (ok) setEditing(false);
            });
          }}
        />
        <button onClick={() => setEditing(false)}>Закрыть без сохранения</button>
      </div>
    );
  }

  return (
    <div className="image-preview">
      <img src={file.text} alt={file.relativePath} />
      <div className="image-caption">{file.relativePath} — просмотр</div>
      <button onClick={() => setEditing(true)}>Редактировать текстуру</button>
    </div>
  );
}
