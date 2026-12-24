/**
 * Мастер создания проекта.
 *
 * Шаги идут в порядке «сначала смысл, потом реализация»: сначала
 * лоадер и версия игры, затем название и производные от него
 * mod id, имя папки и пакет. Пользователю не нужно знать про
 * Loom и ModDevGradle — версии подставляются из живых meta-эндпоинтов.
 */
import { useEffect, useMemo, useState } from "react";
import { useIdeStore } from "../store.js";
import { call } from "../lib/bridge.js";
import type {
  LoaderId,
  LoaderVersionOption,
  PluginLoaderId,
  Toolchain,
} from "../../shared/api.js";

const LOADERS: { id: LoaderId | "plugin"; title: string; note: string }[] = [
  { id: "fabric", title: "Fabric", note: "Лёгкий лоадер, быстрые сборки" },
  { id: "neoforge", title: "NeoForge", note: "Мощнее, больше возможностей" },
  { id: "datapack", title: "Датапак", note: "Данные мира, без Java и сборки" },
  { id: "plugin", title: "Серверный плагин", note: "Paper, Spigot, Purpur, Folia" },
  {
    id: "sandbox",
    title: "Песочница Java",
    note: "Обычный Java-проект: учим язык без Minecraft",
  },
];

/**
 * Ядра серверов внутри карточки «Серверный плагин». Одна карточка на
 * все четыре, потому что плагин — это один и тот же Bukkit-код, а ядро
 * меняет только api-артефакт и репозиторий.
 */
const PLUGIN_CORES: { id: PluginLoaderId; title: string; note: string }[] = [
  { id: "paper", title: "Paper", note: "Стандарт, большинство серверов" },
  { id: "spigot", title: "Spigot", note: "Классика без изменений" },
  { id: "purpur", title: "Purpur", note: "Paper плюс тонкая настройка" },
  { id: "folia", title: "Folia", note: "Многопоточные сервера" },
];

/** Как назвать создаваемый проект в подсказках: «Название мода» и т. п. */
const NOUNS: Record<LoaderId, string> = {
  fabric: "мода",
  neoforge: "мода",
  datapack: "датапака",
  sandbox: "проекта",
  paper: "плагина",
  spigot: "плагина",
  purpur: "плагина",
  folia: "плагина",
};

/** Подпись поля идентификатора: у датапака это namespace данных. */
function idFieldLabel(loader: LoaderId): string {
  if (loader === "datapack") return "Namespace";
  if (loader === "sandbox") return "Имя программы";
  if (loader !== "fabric" && loader !== "neoforge") return "Имя плагина";
  return "Mod id";
}

export function NewProjectWizard() {
  const setView = useIdeStore((state) => state.setView);
  const openProject = useIdeStore((state) => state.openProject);
  const showNotice = useIdeStore((state) => state.showNotice);
  const options = useIdeStore((state) => state.options);
  const loadingOptions = useIdeStore((state) => state.loadingOptions);
  const optionsError = useIdeStore((state) => state.optionsError);
  const loadOptions = useIdeStore((state) => state.loadOptions);

  // Карточка в мастере — это не то же самое, что лоадер: карточка
  // «Серверный плагин» объединяет четыре ядра, и эффективный лоадер
  // вычисляется из выбранного ядра.
  const [card, setCard] = useState<LoaderId | "plugin">("fabric");
  const [pluginLoader, setPluginLoader] = useState<PluginLoaderId>("paper");
  const loader: LoaderId = card === "plugin" ? pluginLoader : card;
  // Песочница — не мод и не плагин: Minecraft в ней нет, а вариант
  // сборки один (Java 21), поэтому часть полей ей не нужна.
  const isSandbox = loader === "sandbox";
  // Путь приходит из главного процесса: строка здесь не нужна, иначе
  // относительное значение создало бы проект в рабочем каталоге приложения.
  const [parentDir, setParentDir] = useState("");
  const [selected, setSelected] = useState<LoaderVersionOption | null>(null);
  const [name, setName] = useState("");
  const [dirName, setDirName] = useState("");
  const [modId, setModId] = useState("");
  const [basePackage, setBasePackage] = useState("");
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    void loadOptions(loader);
  }, [loader, loadOptions]);

  // Сброс выбранной версии при смене лоадера: опции относятся
  // к предыдущему лоадеру и для нового невалидны.
  useEffect(() => {
    setSelected(null);
  }, [loader]);

  // Дефолтная папка — Документы пользователя. Пока она не пришла,
  // поле пустое, и валидация не даст создать проект мимо диалога.
  useEffect(() => {
    let cancelled = false;
    void call("project:defaultParent")
      .then((dir) => {
        if (!cancelled) setParentDir(dir);
      })
      .catch(() => {
        // Пустая папка остаётся: пользователь выберет её через «Обзор…».
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(
    () => options.filter((option) => option.toolchain.loader === loader),
    [options, loader],
  );

  // У песочницы вариант ровно один — Java 21 (LTS). Заставлять
  // выбирать его из списка из одного пункта незачем: подставляем сами,
  // как только каталог ответил.
  useEffect(() => {
    if (!isSandbox) return;
    const only = options.find((option) => option.toolchain.loader === "sandbox");
    if (only && selected?.toolchain.loader !== "sandbox") {
      setSelected(only);
    }
  }, [isSandbox, options, selected]);

  /**
   * Имя, mod id, папка и пакет выводятся из названия, пока пользователь
   * не правил их вручную. Иначе пришлось бы вводить четыре похожих
   * поля подряд, и почти всегда одинаково.
   */
  const derive = async (source: string) => {
    setName(source);
    if (editing) return;
    try {
      const suggestion = await call("project:suggest", { name: source });
      setDirName(suggestion.dirName);
      setModId(suggestion.modId);
      setBasePackage(suggestion.basePackage);
    } catch {
      // Подсказка необязательна: пользователь может заполнить поля сам.
    }
  };

  const markEdited = (setter: (value: string) => void) => (value: string) => {
    setEditing(true);
    setter(value);
  };

  /**
   * Проверка полей по ходу набора.
   *
   * Правила живут в главном процессе — те самые, что сработают при
   * создании. Здесь важно только не спрашивать на каждый символ:
   * проверка идёт через IPC, а поле обновляется на лету.
   */
  const [problems, setProblems] = useState<string[]>([]);

  useEffect(() => {
    if (!selected) {
      setProblems([
        isSandbox ? "Загружаем параметры Java…" : "Выберите версию Minecraft",
      ]);
      return;
    }
    const timer = window.setTimeout(() => {
      void call("project:validate", {
        parentDir,
        dirName: dirName.trim(),
        name: name.trim(),
        modId: modId.trim(),
        basePackage: basePackage.trim(),
        toolchain: selected.toolchain,
      })
        .then((result) => setProblems(result.problems))
        // Сбой проверки — это не «всё в порядке». Если промолчать,
        // кнопка «Создать» загорается на данных, которые никто не
        // смотрел, и ошибка всплывёт позже и в худшем месте.
        .catch((error) =>
          setProblems([
            `Проверка не выполнена: ${error instanceof Error ? error.message : String(error)}`,
          ]),
        );
    }, 250);
    return () => window.clearTimeout(timer);
  }, [selected, parentDir, dirName, name, modId, basePackage, isSandbox]);

  const browse = async () => {
    try {
      const chosen = await call("project:browse");
      if (chosen) {
        setParentDir(chosen);
      }
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  const dirPlaceholder = "имя_проекта";

  const create = async () => {
    if (problems.length > 0 || !selected) return;
    setCreating(true);
    setCreateError(null);
    try {
      const result = await call("project:create", {
        parentDir,
        dirName: dirName.trim(),
        name: name.trim(),
        modId: modId.trim(),
        basePackage: basePackage.trim(),
        toolchain: selected.toolchain satisfies Toolchain,
      });
      await openProject(result.path);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setCreateError(message);
      showNotice("error", message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="wizard-backdrop">
      <div className="wizard">
        <header>
          <h2>Новый проект</h2>
        </header>

        <div className="body">
          {createError && <div className="create-error">{createError}</div>}

          {problems.length > 0 && (
            <div className="problems">
              {problems.map((problem) => (
                <div key={problem}>{problem}</div>
              ))}
            </div>
          )}

          <div className="field">
            <label>Тип проекта</label>
            <div className="loader-picker">
              {LOADERS.map((item) => (
                <button
                  key={item.id}
                  className={card === item.id ? "selected" : ""}
                  onClick={() => setCard(item.id)}
                >
                  <span className="loader-title">{item.title}</span>
                  <span className="loader-note">{item.note}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Ядро выбирается только внутри карточки плагина: версии
              api у ядер свои, и смена ядра перезагружает список. */}
          {card === "plugin" && (
            <div className="field">
              <label>Ядро сервера</label>
              <div className="loader-picker">
                {PLUGIN_CORES.map((core) => (
                  <button
                    key={core.id}
                    className={pluginLoader === core.id ? "selected" : ""}
                    onClick={() => setPluginLoader(core.id)}
                  >
                    <span className="loader-title">{core.title}</span>
                    <span className="loader-note">{core.note}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="field">
            <label>{isSandbox ? "Версия Java" : "Версия Minecraft"}</label>
            {loadingOptions && <div className="hint">Загружаем список версий…</div>}
            {optionsError && (
              <div className="error">
                Не удалось получить версии: {optionsError}
              </div>
            )}
            {!loadingOptions && !optionsError && filtered.length === 0 && (
              <div className="hint">Для этого типа проекта версий не найдено.</div>
            )}
            {/* В песочнице выбирать не из чего: Java 21 LTS — единственный
                вариант, и он уже подставлен. Список из одной строки только
                создавал бы видимость выбора. */}
            {isSandbox ? (
              <div className="hint">
                {selected
                  ? "Java 21 (LTS): компилятор, запуск и ввод с клавиатуры. Minecraft не нужен."
                  : "Готовим параметры сборки…"}
              </div>
            ) : (
              <select
                value={selected?.label ?? ""}
                onChange={(event) =>
                  setSelected(
                    filtered.find((option) => option.label === event.target.value) ?? null,
                  )
                }
              >
                <option value="">Выберите версию</option>
                {filtered.map((option) => (
                  <option key={option.label} value={option.label}>
                    {option.label}
                  </option>
                ))}
              </select>
            )}
            {selected && !isSandbox && (
              <div className="hint">
                {"javaVersion" in selected.toolchain ? (
                  <>
                    Java {selected.toolchain.javaVersion}, сборка на Gradle под Java{" "}
                    {selected.toolchain.gradleRuntimeJava}
                  </>
                ) : (
                  <>
                    Без Java и сборки: датапак — это папка с JSON, формат{" "}
                    {selected.toolchain.packFormat}
                    {selected.toolchain.packFormatMinor > 0
                      ? `.${selected.toolchain.packFormatMinor}`
                      : ""}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="field">
            <label>Название {NOUNS[loader]}</label>
            <input
              type="text"
              value={name}
              placeholder={
                isSandbox ? "Например: Калькулятор" : "Например: Угольные печи"
              }
              onChange={(event) => void derive(event.target.value)}
            />
          </div>

          <div className="form-row">
            <div className="field">
              <label>Имя папки</label>
              <input
                type="text"
                value={dirName}
                onChange={(event) => markEdited(setDirName)(event.target.value)}
              />
              <div className="hint">Латиница, цифры, точка, дефис</div>
            </div>

            {/* Служебный идентификатор нужен загрузчику и командам мода;
                в песочнице его роль играет имя пакета, и лишнее поле
                только сбивало бы с толку. */}
            {!isSandbox && (
              <div className="field">
                <label>{idFieldLabel(loader)}</label>
                <input
                  type="text"
                  value={modId}
                  onChange={(event) => markEdited(setModId)(event.target.value)}
                />
                <div className="hint">Строчная латиница и подчёркивание</div>
              </div>
            )}
          </div>

          {/* Java-пакет нужен только там, где есть Java-классы. */}
          {loader !== "datapack" && (
            <div className="field">
              <label>Базовый пакет</label>
              <input
                type="text"
                value={basePackage}
                onChange={(event) => markEdited(setBasePackage)(event.target.value)}
              />
              <div className="hint">
                {isSandbox
                  ? "Например: com.example.calculator"
                  : "Например: com.example.coalfurnaces"}
              </div>
            </div>
          )}

          <div className="field">
            <label>Папка для проекта</label>
            <div className="path-picker">
              <input type="text" value={parentDir} readOnly title={parentDir} />
              <button type="button" onClick={() => void browse()}>
                Обзор…
              </button>
            </div>
            <div className="hint">
              Внутри будет создана папка «{dirName || dirPlaceholder}».
            </div>
          </div>
        </div>

        <footer>
          <button onClick={() => setView("welcome")} disabled={creating}>
            Отмена
          </button>
          <button
            className="primary"
            onClick={() => void create()}
            disabled={creating || problems.length > 0}
          >
            {creating ? "Создаём…" : "Создать"}
          </button>
        </footer>
      </div>
    </div>
  );
}