/**
 * Диалог правки заготовки: своя заготовка пишется в проекте.
 *
 * Код правится в обычном текстовом поле, а не в Monaco: короткий
 * фрагмент в большом редакторе выглядел бы пустым, и подсветка там
 * стоила бы дороже, чем помогает.
 */
import { useEffect, useState } from "react";
import { useIdeStore } from "../store.js";
import { SNIPPET_GROUPS, type CustomSnippet } from "../../shared/api.js";

/** Идентификатор заготовки из названия: латиница, дефис, точка. */
function slug(title: string): string {
  const cleaned = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "snippet";
}

/** Имя класса из названия: CamelCase. */
function className(title: string): string {
  const parts = title.trim().split(/[^A-Za-z0-9]+/).filter(Boolean);
  const name = parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("");
  return name || "Snippet";
}

export function SnippetDialog() {
  const dialog = useIdeStore((state) => state.snippetDialog);
  const close = useIdeStore((state) => state.closeSnippetDialog);
  const save = useIdeStore((state) => state.saveSnippet);
  const editing = dialog.open ? dialog.snippet : null;

  // Группа по умолчанию — первая из списка. Константа объявлена как
  // readonly-массив, поэтому элемент читается через проверку на
  // undefined: пустого списка групп быть не должно, но типы об этом
  // не знают.
  const defaultGroup = SNIPPET_GROUPS[0] ?? "";

  const [title, setTitle] = useState("");
  const [group, setGroup] = useState<string>(defaultGroup);
  const [description, setDescription] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Диалог один и тот же для создания и правки: форма сбрасывается
  // под открытую заготовку, а не та заготовка, что была до неё.
  useEffect(() => {
    setTitle(editing?.title ?? "");
    setGroup(editing?.group ?? defaultGroup);
    setDescription(editing?.description ?? "");
    setCode(editing?.code ?? "");
    setError(null);
  }, [editing?.id, editing?.code, editing?.title, editing?.group, editing?.description, defaultGroup]);

  if (!dialog.open) return null;

  const submit = async () => {
    if (title.trim() === "") {
      setError("У заготовки должно быть название.");
      return;
    }
    if (code.trim() === "") {
      setError("Пустую заготовку сохранять незачем.");
      return;
    }
    const snippet: CustomSnippet = {
      // У своей заготовки идентификатор не меняется: переименование
      // не должно оставлять в файле вторую копию той же заготовки.
      id: editing?.id ?? slug(title),
      title: title.trim(),
      group,
      description: description.trim() === "" ? undefined : description.trim(),
      className: className(title),
      code,
    };
    await save(snippet);
  };

  return (
    <div className="wizard-backdrop" onClick={close}>
      <div className="wizard snippet-dialog" onClick={(event) => event.stopPropagation()}>
        <header>
          <h2>{editing ? `Заготовка: ${editing.title}` : "Новая заготовка"}</h2>
        </header>
        <div className="body">
          <div className="form-row">
            <div className="field">
              <label htmlFor="snippet-title">Название</label>
              <input
                id="snippet-title"
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Лук с двойным выстрелом"
              />
            </div>
            <div className="field">
              <label htmlFor="snippet-group">Группа</label>
              <input
                id="snippet-group"
                type="text"
                value={group}
                onChange={(event) => setGroup(event.target.value)}
                list="snippet-groups"
              />
              <datalist id="snippet-groups">
                {SNIPPET_GROUPS.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
              <div className="hint">Своё имя группы не запрещено — она появится в списке.</div>
            </div>
          </div>

          <div className="field">
            <label htmlFor="snippet-note">Описание</label>
            <input
              id="snippet-note"
              type="text"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Одна строка о том, что делает код"
            />
          </div>

          <div className="field">
            <label htmlFor="snippet-code">Код</label>
            <textarea
              id="snippet-code"
              className="snippet-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              spellCheck={false}
              rows={14}
            />
            <div className="hint">
              Вставляется как есть. Чтобы код компилировался, добавьте в него{" "}
              <code>package</code> и объявление класса — например, так же, как в
              встроенных заготовках.
            </div>
          </div>

          {error && <div className="create-error">{error}</div>}
        </div>
        <footer>
          <button onClick={close}>Отмена</button>
          <button className="primary" onClick={() => void submit()}>
            Сохранить
          </button>
        </footer>
      </div>
    </div>
  );
}