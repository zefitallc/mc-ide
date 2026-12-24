/**
 * Иконки панели инструментов рабочего окна.
 *
 * Все кнопки тулбара рисуются одним компонентом: текстовые подписи
 * заменены на иконки, а подсказка (title) остаётся — она и объясняет
 * назначение кнопки, и служит доступным именем для скринридера.
 *
 * Иконки в стиле контурных: viewBox 16x16, толщина штриха 1.3,
 * цвет наследуется от кнопки (currentColor), поэтому темы и состояния
 * hover/toggled работают без дополнительных правил.
 */
export type ToolbarIconName =
  | "play"
  | "build"
  | "stop"
  | "server"
  | "server-stop"
  | "console"
  | "blocks"
  | "library"
  | "ai"
  | "folder"
  | "snippets"
  | "book"
  | "settings"
  | "close"
  | "update"
  | "search"
  | "folder-open"
  | "list"
  | "external"
  | "gui";

/** Общая обёртка: единый размер и отсутствие влияния на поток текста. */
function Svg({ children }: { children: React.ReactNode }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/**
 * Иконка кнопки. Неизвестное имя — не ошибка: панель просто останется
 * без иконки, а подсказка всё равно объяснит кнопку.
 */
export function ToolbarIcon({ name }: { name: ToolbarIconName }) {
  switch (name) {
    case "play":
      // Треугольник «запустить».
      return (
        <Svg>
          <path d="M5 3.4 12.4 8 5 12.6Z" />
        </Svg>
      );
    case "build":
      // Гаечный ключ: сборка проекта.
      return (
        <Svg>
          <path d="M10.2 2.6a3 3 0 0 0-3.7 3.7L2.6 10.2a1.6 1.6 0 0 0 2.2 2.2l3.9-3.9a3 3 0 0 0 3.7-3.7l-1.8 1.8-1.9-.5-.5-1.9Z" />
        </Svg>
      );
    case "stop":
      return (
        <Svg>
          <rect x="4" y="4" width="8" height="8" rx="1" />
        </Svg>
      );
    case "server":
      // Стойка сервера.
      return (
        <Svg>
          <rect x="2.5" y="3" width="11" height="4.2" rx="1" />
          <rect x="2.5" y="8.8" width="11" height="4.2" rx="1" />
          <path d="M5 5.1h.01M5 10.9h.01" />
        </Svg>
      );
    case "server-stop":
      return (
        <Svg>
          <rect x="2.5" y="3" width="11" height="4.2" rx="1" />
          <rect x="2.5" y="8.8" width="11" height="4.2" rx="1" />
          <path d="M7 5.1h2M7 10.9h2" />
        </Svg>
      );
    case "console":
      // Терминал: скобки и курсор.
      return (
        <Svg>
          <path d="M2.6 4.4 5.2 6.6 2.6 8.8" />
          <path d="M7 11.2h6.4" />
        </Svg>
      );
    case "blocks":
      // Два кубика: блок или предмет.
      return (
        <Svg>
          <path d="M6 1.8 9.4 3.6v3.6L6 9 2.6 7.2V3.6Z" />
          <path d="M6 1.8 9.4 3.6M6 1.8 2.6 3.6M6 5.4V9" />
          <path d="M10.6 7.4 13.4 8.9v3l-2.8 1.5-2.8-1.5v-3Z" />
        </Svg>
      );
    case "library":
      // Полка с книгами.
      return (
        <Svg>
          <path d="M3 2.6v10.8M6.2 2.6v10.8M9.4 2.6v10.8M12.6 2.6v10.8" />
          <path d="M2 2.6h12.6M2 13.4h12.6" />
        </Svg>
      );
    case "ai":
      // Искры: нейросеть.
      return (
        <Svg>
          <path d="M8 2.2v3M8 10.8v3M2.2 8h3M10.8 8h3" />
          <path d="M4.3 4.3 6 6M10 10l1.7 1.7M11.7 4.3 10 6M6 10l-1.7 1.7" />
        </Svg>
      );
    case "folder":
      return (
        <Svg>
          <path d="M1.8 4.4a1 1 0 0 1 1-1h3l1.4 1.6h5.9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1Z" />
        </Svg>
      );
    case "snippets":
      // Лист с уголком: готовый код.
      return (
        <Svg>
          <path d="M4 1.9h4.8L12.8 6v8.1H4Z" />
          <path d="M8.6 1.9V6h4.2" />
          <path d="M6 9.4h5M6 11.8h3.4" />
        </Svg>
      );
    case "book":
      // Раскрытая книга: справочник по языку.
      return (
        <Svg>
          <path d="M8 4.2C6.7 3.1 4.6 2.8 2.4 3.2v9c2.2-.4 4.3-.1 5.6 1 1.3-1.1 3.4-1.4 5.6-1v-9c-2.2-.4-4.3-.1-5.6 1Z" />
          <path d="M8 4.2v9" />
        </Svg>
      );
    case "settings":
      return (
        <Svg>
          <circle cx="8" cy="8" r="2.1" />
          <path d="M8 1.4v1.7M8 12.9v1.7M1.4 8h1.7M12.9 8h1.7M3.3 3.3l1.2 1.2M11.5 11.5l1.2 1.2M12.7 3.3l-1.2 1.2M4.5 11.5l-1.2 1.2" />
        </Svg>
      );
    case "close":
      return (
        <Svg>
          <path d="M4 4l8 8M12 4l-8 8" />
        </Svg>
      );
    case "update":
      return (
        <Svg>
          <path d="M13 8a5 5 0 1 1-1.6-3.7" />
          <path d="M13.4 2.6v3.1h-3.1" />
        </Svg>
      );
    case "search":
      return (
        <Svg>
          <circle cx="7" cy="7" r="4" />
          <path d="M10.2 10.2 13.4 13.4" />
        </Svg>
      );
    case "folder-open":
      return (
        <Svg>
          <path d="M1.8 5.2a1 1 0 0 1 1-1h3l1.2 1.4h6.2a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1Z" />
          <path d="M1.8 6.4h12.4" />
        </Svg>
      );
    case "list":
      return (
        <Svg>
          <path d="M3.2 4.2h9.6M3.2 8h9.6M3.2 11.8h9.6" />
        </Svg>
      );
    case "external":
      return (
        <Svg>
          <path d="M10.6 5.4 13.4 2.6M13.4 2.6H9.8M13.4 2.6v3.6" />
          <path d="M6.4 2.6H3.6a1 1 0 0 0-1 1v8.8a1 1 0 0 0 1 1h8.8a1 1 0 0 0 1-1V9.6" />
        </Svg>
      );
    case "gui":
      // Окно с сеткой: конструктор интерфейсов.
      return (
        <Svg>
          <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.2" />
          <path d="M2.2 6h11.6M6 6v7.2M6 9.4h7.8M6 12h7.8" />
        </Svg>
      );
  }
}
