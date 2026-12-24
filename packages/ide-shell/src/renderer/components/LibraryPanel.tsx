/**
 * Библиотека созданных блоков и предметов.
 *
 * Список строится из .mcide/elements.json — журнала свойств внутри
 * проекта. Клик по карточке открывает тот же диалог характеристик,
 * что и создание, но в режиме редактирования: изменения перезаписывают
 * файлы элемента (имя и пакет не меняются) и обновляют запись.
 *
 * У каждой карточки есть действия Blockbench: заменить модель экспортом
 * (Java Block/Item) и открыть текущую модель в Blockbench (.bbmodel).
 * Импортированные элементы помечаются в карточке, чтобы было видно,
 * какая модель у элемента без открытия файлов.
 */
import { useState } from "react";
import { useIdeStore } from "../store.js";
import { call } from "../lib/bridge.js";
import type { ElementRecord } from "../../shared/api.js";

export function LibraryPanel() {
  const library = useIdeStore((state) => state.library);
  const editElement = useIdeStore((state) => state.editElement);
  const forgetElement = useIdeStore((state) => state.forgetElement);
  const setLibraryOpen = useIdeStore((state) => state.setLibraryOpen);
  const projectDir = useIdeStore((state) => state.projectDir);
  const loadLibrary = useIdeStore((state) => state.loadLibrary);
  const showNotice = useIdeStore((state) => state.showNotice);
  /** Имя элемента, для которого идёт действие с Blockbench. */
  const [bbBusy, setBbBusy] = useState<string | null>(null);

  const remove = (record: ElementRecord) => {
    // Файлы элемента остаются в проекте: библиотека — журнал, а не
    // владелец классов. Подтверждение предупреждает о расхождении.
    const ok = window.confirm(
      `Убрать «${record.name}» из библиотеки?\n\n` +
        "Файлы элемента в проекте останутся — изменятся только карточка.",
    );
    if (ok) void forgetElement(record.name);
  };

  const importFromBlockbench = async (record: ElementRecord) => {
    if (!projectDir || bbBusy) return;
    setBbBusy(record.name);
    try {
      const result = await call("blockbench:importModel", {
        projectDir,
        kind: record.kind,
        name: record.name,
      });
      if (result.canceled) return;
      await loadLibrary();
      showNotice(
        "info",
        result.missingTextures.length > 0
          ? `Модель «${record.name}» заменена. Не найдены PNG текстур: ${result.missingTextures.join(", ")} — они сохранили исходные ссылки.`
          : `Модель «${record.name}» заменена файлами из Blockbench (${result.imported.length}).`,
      );
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    } finally {
      setBbBusy(null);
    }
  };

  const openInBlockbench = async (record: ElementRecord) => {
    if (!projectDir || bbBusy) return;
    setBbBusy(record.name);
    try {
      const result = await call("blockbench:open", {
        projectDir,
        kind: record.kind,
        name: record.name,
      });
      showNotice(
        "info",
        result.opened
          ? "Проект модели открыт в Blockbench. Экспортируйте результат как Java Block/Item и импортируйте обратно."
          : "Blockbench не найден в системе — файл модели выделен в проводнике. Откройте его в Blockbench (Файл → Открыть) и экспортируйте обратно как Java Block/Item.",
      );
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    } finally {
      setBbBusy(null);
    }
  };

  return (
    <div className="library-panel">
      <div className="sidebar-header">
        <h3>Библиотека элементов</h3>
        <div className="sidebar-actions">
          <button title="Закрыть" onClick={() => setLibraryOpen(false)}>
            ✕
          </button>
        </div>
      </div>
      {library.length === 0 ? (
        <div className="library-empty">
          Пока пусто. Создайте блок или предмет кнопкой «Блок/предмет» —
          карточка с характеристиками появится здесь.
        </div>
      ) : (
        <div className="library-list">
          {library.map((record) => (
            <div
              key={record.name}
              className="library-card"
              role="button"
              tabIndex={0}
              title="Открыть характеристики"
              onClick={() => editElement(record)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") editElement(record);
              }}
            >
              <div className="library-top">
                {record.spec.textureDataUrl ? (
                  <img className="library-thumb" src={record.spec.textureDataUrl} alt="" />
                ) : record.spec.modelSource === "blockbench" ? (
                  <span className="library-thumb library-thumb-bb" title="Модель из Blockbench">
                    🧊
                  </span>
                ) : (
                  <span className="library-thumb library-thumb-empty" aria-hidden />
                )}
                <div className="library-meta">
                  <span className="library-name">
                    {record.spec.displayName?.trim() || record.name}
                  </span>
                  <span className="library-note">
                    {record.kind === "block" ? "Блок" : "Предмет"} · {record.name}
                    {record.spec.modelSource === "blockbench" ? " · модель Blockbench" : ""}
                  </span>
                </div>
                <button
                  className="library-remove"
                  title="Убрать из библиотеки"
                  onClick={(event) => {
                    event.stopPropagation();
                    remove(record);
                  }}
                >
                  🗑
                </button>
              </div>
              <div className="library-actions">
                <button
                  title="Заменить модель файлами, экспортированными из Blockbench (Java Block/Item)"
                  disabled={bbBusy === record.name}
                  onClick={(event) => {
                    event.stopPropagation();
                    void importFromBlockbench(record);
                  }}
                >
                  {record.spec.modelSource === "blockbench" ? "Заменить модель…" : "Импорт из Blockbench…"}
                </button>
                <button
                  title="Собрать .bbmodel из модели элемента и открыть в Blockbench"
                  disabled={bbBusy === record.name}
                  onClick={(event) => {
                    event.stopPropagation();
                    void openInBlockbench(record);
                  }}
                >
                  В Blockbench
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}