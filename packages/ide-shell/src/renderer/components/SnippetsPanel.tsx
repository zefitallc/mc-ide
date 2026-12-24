/**
 * Панель заготовок: готовые куски кода, сгруппированные по теме.
 *
 * Заготовку можно либо скопировать в буфер, либо сразу создать из неё
 * файл класса в проекте — второе полезнее: код попадает в пакет
 * snippets, его видно в дереве и он сразу компилируется вместе с модом.
 *
 * Свои заготовки пользователь пишет здесь же, и они хранятся в проекте
 * (.mcide/snippets.json), а не в настройках IDE: заготовка — часть
 * мода, и в другом проекте она может быть неуместна.
 */
import { useIdeStore } from "../store.js";
import { SNIPPET_GROUPS } from "../../shared/api.js";

const BUILTIN_GROUPS: readonly string[] = SNIPPET_GROUPS;

/**
 * Группы в порядке из generators: свои группы, добавленные
 * пользователем, идут после встроенных — иначе список «прыгал» бы при
 * каждом сохранении своей заготовки.
 */
function orderedGroups(groups: string[]): string[] {
  const known = BUILTIN_GROUPS.filter((group) => groups.includes(group));
  const custom = [...new Set(groups.filter((group) => !BUILTIN_GROUPS.includes(group)))];
  return [...known, ...custom.sort((a, b) => a.localeCompare(b))];
}

export function SnippetsPanel() {
  const open = useIdeStore((state) => state.snippetsOpen);
  const snippets = useIdeStore((state) => state.snippets);
  const expanded = useIdeStore((state) => state.snippetGroups);
  const manifest = useIdeStore((state) => state.manifest);
  const setOpen = useIdeStore((state) => state.setSnippetsOpen);
  const toggleGroup = useIdeStore((state) => state.toggleSnippetGroup);
  const copy = useIdeStore((state) => state.copySnippet);
  const insert = useIdeStore((state) => state.insertSnippet);
  const editSnippet = useIdeStore((state) => state.editSnippet);
  const forgetSnippet = useIdeStore((state) => state.forgetSnippet);

  if (!open) return null;

  // Заготовки с Java-кодом есть у модов и плагинов; у датапака Java
  // не компилируется, и вставленный файл просто некуда положить.
  const isJavaProject = Boolean(manifest) && manifest!.loader !== "datapack";
  const groups = orderedGroups([...new Set(snippets.map((item) => item.group))]);

  return (
    <div className="snippets-panel">
      <div className="sidebar-header">
        <h3>Заготовки кода</h3>
        <div className="sidebar-actions">
          <button onClick={() => editSnippet(null)} title="Добавить свою заготовку">
            Своя
          </button>
          <button title="Закрыть" onClick={() => setOpen(false)}>
            ✕
          </button>
        </div>
      </div>

      {!isJavaProject ? (
        <p className="snippets-hint">
          Заготовки с Java-кодом доступны в модах (Fabric, NeoForge) и в плагинах (Paper,
          Spigot, Purpur, Folia). В этом проекте (
          {manifest?.loader ?? "загрузчик неизвестен"}) используются другие механизмы.
        </p>
      ) : snippets.length === 0 ? (
        <p className="snippets-hint">
          Заготовок пока нет. Нажмите «Своя», чтобы добавить свою.
        </p>
      ) : (
        <div className="snippets-groups">
          {groups.map((group) => {
            const items = snippets.filter((snippet) => snippet.group === group);
            const isOpen = expanded.has(group);
            return (
              <div key={group} className="snippets-group">
                <button className="snippets-group-head" onClick={() => toggleGroup(group)}>
                  <span className={`twisty ${isOpen ? "open" : ""}`}>▶</span>
                  <span className="name">{group}</span>
                  <span className="count">{items.length}</span>
                </button>
                {isOpen &&
                  items.map((snippet) => (
                    <div key={snippet.id} className="snippet-card">
                      <div className="snippet-title">
                        {snippet.title}
                        {snippet.custom && <span className="badge">своя</span>}
                        {snippet.needsBlockstate && (
                          <span
                            className="badge"
                            title="Блоку с состояниями нужен файл blockstate.json — без него игра упадёт при загрузке мира"
                          >
                            нужен blockstate
                          </span>
                        )}
                        {snippet.sourceSet === "client" && (
                          <span
                            className="badge"
                            title="Клиентский код: файл ляжет в src/client/java, где в classpath есть net.minecraft.client"
                          >
                            клиентский
                          </span>
                        )}
                      </div>
                      <div className="snippet-note">{snippet.description}</div>
                      <div className="snippet-actions">
                        <button
                          onClick={() => void insert(snippet)}
                          title="Создать файл класса в проекте"
                        >
                          Вставить в проект
                        </button>
                        <button
                          onClick={() => void copy(snippet)}
                          title="Скопировать код в буфер обмена"
                        >
                          Копировать
                        </button>
                        {snippet.custom && (
                          <>
                            <button onClick={() => editSnippet(snippet)}>Править</button>
                            <button
                              className="danger"
                              onClick={() => void forgetSnippet(snippet.id)}
                            >
                              Убрать
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            );
          })}
        </div>
      )}

      <div className="snippets-footer">
        Свои заготовки хранятся в <code>.mcide/snippets.json</code> проекта — их можно
        править и руками.
      </div>
    </div>
  );
}