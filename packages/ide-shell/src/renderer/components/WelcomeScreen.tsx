/**
 * Экран приветствия: выбор нового проекта или открытие недавнего.
 */
import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useIdeStore } from "../store.js";
import { call } from "../lib/bridge.js";
import { LOADER_TITLES, type LoaderId, type RecentProject } from "../../shared/api.js";

/** Иконка «стрелка вниз в кружке». */
function UpdateIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.6" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M8 4.6v6.2M5.4 8.4 8 11l2.6-2.6"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Иконка «шестерёнка». */
function SettingsIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M8 1.4v1.8M8 12.8v1.8M1.4 8h1.8M12.8 8h1.8M3.3 3.3l1.3 1.3M11.4 11.4l1.3 1.3M12.7 3.3l-1.3 1.3M4.6 11.4l-1.3 1.3"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

type RecentMenu = {
  x: number;
  y: number;
  item: RecentProject;
};

export function WelcomeScreen() {
  const recent = useIdeStore((state) => state.recent);
  const setView = useIdeStore((state) => state.setView);
  const setGuiStudioOpen = useIdeStore((state) => state.setGuiStudioOpen);
  const openProject = useIdeStore((state) => state.openProject);
  const showNotice = useIdeStore((state) => state.showNotice);
  const updateState = useIdeStore((state) => state.updateState);
  const setSettingsOpen = useIdeStore((state) => state.setSettingsOpen);
  const forgetRecent = useIdeStore((state) => state.forgetRecent);
  const deleteRecent = useIdeStore((state) => state.deleteRecent);
  const [opening, setOpening] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [menu, setMenu] = useState<RecentMenu | null>(null);
  // Версия приходит из главного процесса: захардкоженная здесь
  // расходилась с реальной при каждом релизе.
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void call("app:version")
      .then((value) => {
        if (!cancelled) setVersion(value);
      })
      .catch(() => {
        // Без версии просто не показываем строку.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const checkUpdates = async () => {
    setChecking(true);
    try {
      await call("update:check");
      const state = useIdeStore.getState().updateState;
      if (state.type === "idle") {
        showNotice("info", `Обновлений нет — у вас последняя версия mc-ide${version ? ` v${version}` : ""}.`);
      } else if (state.type === "ready") {
        showNotice(
          "info",
          state.reinstall
            ? `Найден установщик версии ${state.version} — она совпадает с текущей. Нажмите «Переустановить», если сборку пересобрали под тем же номером.`
            : `Найден установщик версии ${state.version}. Нажмите «Установить», чтобы обновиться.`,
        );
      } else if (state.type === "available") {
        showNotice("info", `Доступна версия ${state.version}. Нажмите «Скачать», чтобы обновиться.`);
      }
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    } finally {
      setChecking(false);
    }
  };

  /** Ручной выбор установщика: папку сборки сервис мог не угадать. */
  const pickInstaller = async () => {
    try {
      const { picked } = await call("update:pick");
      if (picked) {
        showNotice("info", "Установщик выбран. Нажмите «Установить», чтобы поставить его.");
      }
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  const install = async () => {
    if (updateState.type !== "ready") return;
    try {
      await call("update:install", { path: updateState.path });
      // Приложение закроется, установщик отработает и запустит новую версию.
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  const download = async () => {
    if (updateState.type !== "available") return;
    try {
      await call("update:download", { url: updateState.url });
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  const open = async (path: string) => {
    setOpening(path);
    try {
      await openProject(path);
    } finally {
      setOpening(null);
    }
  };

  /**
   * Правый клик по проекту в списке.
   *
   * Свой обработчик нужен из-за системного меню: без preventDefault
   * Windows показывает своё «Открыть/Копировать» поверх нашего.
   */
  const onRecentContextMenu = (item: RecentProject, event: ReactMouseEvent) => {
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, item });
  };

  const forget = (item: RecentProject) => {
    setMenu(null);
    void forgetRecent(item.path);
  };

  const destroy = (item: RecentProject) => {
    setMenu(null);
    // Удаление с диска спрашивается дважды и говорит, что именно
    // будет стёрто: проект в списке может весить сотни мегагабайт
    // сборок, а восстановить его неоткуда.
    if (!window.confirm(`Удалить проект «${item.name}» вместе со всей папкой?\n\n${item.path}\n\nФайлы проекта будут стёрты безвозвратно.`)) {
      return;
    }
    void deleteRecent(item.path);
  };

  return (
    <div className="welcome">
      <div className="welcome-inner">
        <h1>mc-ide</h1>
        {version && <p className="version">v{version}</p>}
        <p className="subtitle">
          Создание модов для Minecraft с настоящей Java-разработкой.
        </p>

        <div className="welcome-actions">
          <button className="primary" onClick={() => setView("wizard")}>
            Создать проект
          </button>
          <button
            onClick={() => setGuiStudioOpen(true)}
            title="Отдельная студия для рисования интерфейсов Minecraft: меню сервера, кнопки, иконки, экспорт в код и ZIP"
          >
            GUI-студия
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            title="Тема оформления и акцентный цвет"
          >
            <SettingsIcon />
            Настройки
          </button>
          <button onClick={() => void checkUpdates()} disabled={checking} title="Проверить наличие новой версии">
            <UpdateIcon />
            {checking ? "Проверяем…" : "Обновить"}
          </button>
          {updateState.type === "available" && (
            <button className="primary" onClick={() => void download()}>
              Скачать {updateState.version}
            </button>
          )}
          {updateState.type === "downloading" && (
            <span className="badge">Скачивание {updateState.percent}%</span>
          )}
          {updateState.type === "ready" && (
            <button className="primary" onClick={() => void install()}>
              {updateState.reinstall ? "Переустановить" : "Установить"}
              {updateState.version ? ` ${updateState.version}` : ""} и перезапустить
            </button>
          )}
          {updateState.type === "error" && (
            <span className="update-error">{updateState.message}</span>
          )}
          <button
            onClick={() => void pickInstaller()}
            title="Указать установщик вручную, если сборка лежит не в папке dist"
          >
            Выбрать установщик…
          </button>
        </div>

        {recent.length === 0 ? (
          <p className="empty-hint">Недавних проектов пока нет.</p>
        ) : (
          <div className="recent-list">
            {recent.map((item) => (
              <div
                key={item.path}
                className="recent-item"
                onClick={() => void open(item.path)}
                onContextMenu={(event) => onRecentContextMenu(item, event)}
                title="Правый клик — действия с проектом"
              >
                <div>
                  <div className="name">
                    {opening === item.path ? "Открываем…" : item.name}
                  </div>
                  <div className="meta">
                    {LOADER_TITLES[item.loader as LoaderId] ?? item.loader}
                    {item.gameVersion ? ` · Minecraft ${item.gameVersion}` : ""}
                  </div>
                </div>
                <div className="path" title={item.path}>
                  {item.path}
                </div>
              </div>
            ))}
          </div>
        )}

        {recent.length > 0 && (
          <p className="recent-hint">
            Правый клик по проекту — открыть, убрать из списка или удалить с диска.
          </p>
        )}

        {menu && (
          <RecentContextMenu
            state={menu}
            onClose={() => setMenu(null)}
            onOpen={() => void open(menu.item.path)}
            onForget={() => forget(menu.item)}
            onDelete={() => destroy(menu.item)}
          />
        )}
      </div>
    </div>
  );
}

/**
 * Меню проекта из списка недавних.
 *
 * «Убрать из списка» и «Удалить с диска» — разные вещи: первое
 * забывает проект, второе стирает папку. Обе команды доступны рядом,
 * потому что иначе пользователю пришлось бы угадывать, что именно
 * делает кнопка удаления.
 */
function RecentContextMenu({
  state,
  onClose,
  onOpen,
  onForget,
  onDelete,
}: {
  state: RecentMenu;
  onClose: () => void;
  onOpen: () => void;
  onForget: () => void;
  onDelete: () => void;
}) {
  // Меню не должно уезжать за край окна: позиция задаётся курсором,
  // а курсор может быть где угодно.
  const style = {
    left: Math.min(state.x, window.innerWidth - 220),
    top: Math.min(state.y, window.innerHeight - 140),
  };

  return (
    <>
      <div className="menu-backdrop" onClick={onClose} onContextMenu={onClose} />
      <div
        className="context-menu"
        style={style}
        onClick={(event) => event.stopPropagation()}
      >
        <button onClick={onOpen}>Открыть</button>
        <hr />
        <button onClick={onForget}>Убрать из списка</button>
        <button className="danger" onClick={onDelete}>
          Удалить с диска
        </button>
      </div>
    </>
  );
}