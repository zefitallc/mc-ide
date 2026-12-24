/**
 * Настройки оформления.
 *
 * Выбор темы и акцента делается прямо здесь, а описать свои темы
 * можно в settings.json — путь к файлу показан внизу диалога, кнопка
 * открывает его в системном редакторе. Встроенных тем две, список
 * своих тем подхватывается кнопкой «Обновить»: файл пользователь
 * правит руками, а IDE следит за ним только по нажатию.
 *
 * Размеры шрифтов, ширина панели и поведение редактора — отдельная
 * группа: это настройки конкретного окна, они лежат в localStorage и
 * применяются сразу, не дожидаясь записи общего файла настроек.
 */
import { useState, type CSSProperties } from "react";
import { useIdeStore, DEFAULT_UI_PREFERENCES } from "../store.js";
import { call } from "../lib/bridge.js";
import { themeList } from "../lib/theme.js";

function RangeField({
  label,
  value,
  min,
  max,
  step = 1,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <label className="ui-slider">
      <span className="ui-slider-head">
        <span>{label}</span>
        <span className="ui-slider-value">
          {value}
          {suffix}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ "--fill": `${fill}%` } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="switch-row">
      <span className="switch-text">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="switch" aria-hidden="true" />
    </label>
  );
}

export function SettingsDialog() {
  const open = useIdeStore((state) => state.settingsOpen);
  const settings = useIdeStore((state) => state.settings);
  const ui = useIdeStore((state) => state.ui);
  const setOpen = useIdeStore((state) => state.setSettingsOpen);
  const setTheme = useIdeStore((state) => state.setTheme);
  const setAccent = useIdeStore((state) => state.setAccent);
  const setUi = useIdeStore((state) => state.setUi);
  const loadSettings = useIdeStore((state) => state.loadSettings);
  const showNotice = useIdeStore((state) => state.showNotice);
  const [reloading, setReloading] = useState(false);

  if (!open || !settings) return null;

  const themes = themeList(settings);
  // Поле выбора цвета требует #rrggbb: короткая запись и альфа-канал
  // браузер в input[color] не понимает.
  const accent = settings.accent
    ? settings.accent.length === 7
      ? settings.accent
      : "#0e639c"
    : "#0e639c";

  const openFile = async () => {
    try {
      await call("app:openSettingsFile");
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  const reload = async () => {
    setReloading(true);
    try {
      await loadSettings();
    } finally {
      setReloading(false);
    }
  };

  return (
    <div className="wizard-backdrop" onClick={() => setOpen(false)}>
      <div
        className="wizard settings-dialog"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-label="Настройки"
      >
        <header>
          <h2>Настройки</h2>
        </header>
        <div className="body">
          <h3>Тема оформления</h3>
          <div className="theme-list">
            {themes.map((theme) => (
              <button
                key={theme.id}
                className={`theme-card${settings.theme === theme.id ? " selected" : ""}`}
                onClick={() => void setTheme(theme.id)}
                title={theme.custom ? "Своя тема из settings.json" : undefined}
              >
                <span
                  className="theme-swatch"
                  style={{ background: theme.swatch.bg, borderColor: theme.swatch.raised }}
                >
                  <span className="theme-swatch-bar" style={{ background: theme.swatch.accent }} />
                  <span className="theme-swatch-line" style={{ background: theme.swatch.raised }} />
                  <span
                    className="theme-swatch-line short"
                    style={{ background: theme.swatch.accent }}
                  />
                </span>
                <span className="theme-name">
                  {theme.label}
                  {theme.custom && <span className="theme-badge">своя</span>}
                </span>
              </button>
            ))}
          </div>

          <h3>Акцентный цвет</h3>
          <div className="accent-row">
            <input
              type="color"
              value={accent}
              onChange={(event) => void setAccent(event.target.value)}
              title="Акцентный цвет интерфейса"
            />
            <button onClick={() => void setAccent(null)} disabled={settings.accent === null}>
              Цвет темы
            </button>
            <button onClick={() => void reload()} disabled={reloading}>
              {reloading ? "Читаем…" : "Обновить"}
            </button>
          </div>

          <h3>Редактор кода</h3>
          <RangeField
            label="Размер шрифта"
            value={ui.editorFontSize}
            min={11}
            max={22}
            suffix=" px"
            onChange={(editorFontSize) => setUi({ editorFontSize })}
          />
          <div className="switch-list">
            <ToggleRow
              label="Мини-карта"
              hint="Обзор всего файла справа от кода"
              checked={ui.minimap}
              onChange={(minimap) => setUi({ minimap })}
            />
            <ToggleRow
              label="Перенос строк"
              hint="Длинные строки не уходят за край окна"
              checked={ui.wordWrap}
              onChange={(wordWrap) => setUi({ wordWrap })}
            />
            <ToggleRow
              label="Плавная прокрутка"
              hint="Колесо мыши двигает код с инерцией"
              checked={ui.smoothScrolling}
              onChange={(smoothScrolling) => setUi({ smoothScrolling })}
            />
            <ToggleRow
              label="Подсветка активной строки"
              hint="Строка с курсором чуть отличается по фону"
              checked={ui.highlightActiveLine}
              onChange={(highlightActiveLine) => setUi({ highlightActiveLine })}
            />
          </div>

          <h3>Консоль и раскладка</h3>
          <RangeField
            label="Шрифт консоли"
            value={ui.consoleFontSize}
            min={10}
            max={18}
            suffix=" px"
            onChange={(consoleFontSize) => setUi({ consoleFontSize })}
          />
          <RangeField
            label="Ширина панели файлов"
            value={ui.sidebarWidth}
            min={200}
            max={460}
            step={10}
            suffix=" px"
            onChange={(sidebarWidth) => setUi({ sidebarWidth })}
          />
          <p className="settings-hint compact">
            Ширину панели можно менять и перетаскиванием её правой границы, а высоту
            консоли — перетаскиванием разделителя над ней.
          </p>

          <h3>Свои темы</h3>
          <p className="settings-hint">
            Темы добавляются в файл настроек в поле <code>themes</code>:{" "}
            <code>{'{"themes":{"sepia":{"label":"Сепия","base":"dark","tokens":{"--bg":"#2b2118"}}}}'}</code>
            . В токенах перечисляются CSS-переменные интерфейса, остальные берутся от
            темы-базы. Кнопка «Обновить» перечитывает файл — до неё изменения из
            JSON не видны.
          </p>
          <div className="settings-file">
            <span className="path" title={settings.filePath}>
              {settings.filePath}
            </span>
            <button onClick={() => void openFile()}>Открыть файл</button>
          </div>
        </div>

        <footer>
          <button
            className="settings-reset"
            onClick={() => setUi({ ...DEFAULT_UI_PREFERENCES })}
            title="Вернуть размеры шрифтов, ширину панели и поведение редактора"
          >
            Сбросить вид
          </button>
          <span className="footer-spacer" />
          <button className="primary" onClick={() => setOpen(false)}>
            Готово
          </button>
        </footer>
      </div>
    </div>
  );
}
