/**
 * Панель «Основы Java»: справочник по языку для режима песочницы.
 *
 * Задача панели — не заменить учебник, а держать под рукой то, что
 * забывается первым: диапазоны типов, синтаксис ввода-вывода, циклы.
 * Пример можно скопировать или вставить прямо в позицию курсора —
 * второй вариант экономит время и не требует переключения окон.
 */
import { useIdeStore } from "../store.js";
import { JAVA_BASICS } from "../lib/java-basics.js";

export function JavaBasicsPanel() {
  const open = useIdeStore((state) => state.javaBasicsOpen);
  const closed = useIdeStore((state) => state.javaBasicsClosed);
  const setOpen = useIdeStore((state) => state.setJavaBasicsOpen);
  const toggleGroup = useIdeStore((state) => state.toggleJavaBasicsGroup);
  const copy = useIdeStore((state) => state.copyText);
  const insert = useIdeStore((state) => state.insertText);
  const activeFile = useIdeStore((state) => state.activeFile);

  if (!open) return null;

  return (
    <div className="snippets-panel java-basics-panel">
      <div className="sidebar-header">
        <h3>Основы Java</h3>
        <div className="sidebar-actions">
          <button title="Закрыть" onClick={() => setOpen(false)}>
            ✕
          </button>
        </div>
      </div>

      <p className="snippets-hint">
        Короткие примеры языка. «В редактор» вставляет код туда, где стоит курсор
        {activeFile ? "" : " (сначала откройте Java-файл)"}. Импорты из примера
        перенесите в начало файла, а вставленное можно отменить через Ctrl+Z.
      </p>

      <div className="snippets-groups">
        {JAVA_BASICS.map((group) => {
          // Хранятся свёрнутые группы: новая подсказка сразу видна.
          const isOpen = !closed.has(group.title);
          return (
            <div key={group.title} className="snippets-group">
              <button className="snippets-group-head" onClick={() => toggleGroup(group.title)}>
                <span className={`twisty ${isOpen ? "open" : ""}`}>▶</span>
                <span className="name">{group.title}</span>
                <span className="count">{group.items.length}</span>
              </button>

              {isOpen &&
                group.items.map((item) => (
                  <div key={item.id} className="snippet-card">
                    <div className="snippet-title">{item.title}</div>
                    <div className="snippet-note">{item.note}</div>
                    <pre className="basics-code">{item.code}</pre>
                    <div className="snippet-actions">
                      <button
                        onClick={() => insert(item.code)}
                        title="Вставить пример в открытый Java-файл на место курсора"
                      >
                        В редактор
                      </button>
                      <button
                        onClick={() => void copy(item.code)}
                        title="Скопировать пример в буфер обмена"
                      >
                        Копировать
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          );
        })}
      </div>

      <div className="snippets-footer">
        Песочница — обычный Java-проект: здесь нет Minecraft, зато есть
        компилятор, запуск и ввод с клавиатуры.
      </div>
    </div>
  );
}
