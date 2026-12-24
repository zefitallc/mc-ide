/**
 * Панель нейросети.
 *
 * Работает с любым OpenAI-совместимым API: OpenAI, OpenRouter, локальные
 * Ollama (http://localhost:11434/v1) и LM Studio. Запрос делает главный
 * процесс, ответ приходит событиями ai:chunk — renderer сети не видит.
 */
import { useEffect, useState } from "react";
import { useIdeStore } from "../store.js";

export function AiPanel() {
  const aiMessages = useIdeStore((state) => state.aiMessages);
  const aiStreaming = useIdeStore((state) => state.aiStreaming);
  const aiInfo = useIdeStore((state) => state.aiInfo);
  const aiLoadState = useIdeStore((state) => state.aiLoadState);
  const aiConfigure = useIdeStore((state) => state.aiConfigure);
  const aiSend = useIdeStore((state) => state.aiSend);
  const aiStop = useIdeStore((state) => state.aiStop);
  const setAiOpen = useIdeStore((state) => state.setAiOpen);
  const aiPrefill = useIdeStore((state) => state.aiPrefill);
  const consumeAiPrefill = useIdeStore((state) => state.consumeAiPrefill);
  const activeFile = useIdeStore((state) => state.activeFile);
  const files = useIdeStore((state) => state.files);

  const [showSettings, setShowSettings] = useState(false);
  const [draft, setDraft] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [savingError, setSavingError] = useState<string | null>(null);

  useEffect(() => {
    void aiLoadState();
  }, [aiLoadState]);

  // Текст из GUI-студии (или другого инструмента): подставляем в поле
  // ввода, чтобы пользователь мог его дополнить и отправить.
  useEffect(() => {
    if (!aiPrefill) return;
    setDraft(aiPrefill.text);
    consumeAiPrefill();
  }, [aiPrefill, consumeAiPrefill]);

  const openSettings = () => {
    setBaseUrl(aiInfo?.baseUrl ?? "");
    setModel(aiInfo?.model ?? "");
    setApiKey("");
    setSavingError(null);
    setShowSettings(true);
  };

  // Переключатель: кнопка должна делать видимое действие в обоих
  // состояниях. Раньше настройки открывались сами при первом запуске,
  // и клик по шестерёнке «ничего не делал» — форма уже была открыта.
  const toggleSettings = () => {
    if (showSettings) {
      setShowSettings(false);
      return;
    }
    openSettings();
  };

  const save = async () => {
    setSavingError(null);
    try {
      await aiConfigure({ baseUrl, apiKey, model });
      setShowSettings(false);
    } catch (error) {
      setSavingError(error instanceof Error ? error.message : String(error));
    }
  };

  const send = () => {
    const text = draft;
    setDraft("");
    void aiSend(text);
  };

  const attachActiveFile = () => {
    const file = files.find((item) => item.path === activeFile);
    if (!file) return;
    setDraft(
      (prev) =>
        `${prev}${prev && !prev.endsWith("\n") ? "\n\n" : ""}` +
        `Файл ${file.relativePath}:\n\`\`\`\n${file.text}\n\`\`\`\n`,
    );
  };

  const lastIsAssistant = aiMessages[aiMessages.length - 1]?.role === "assistant";

  return (
    <div className="ai-panel">
      <header className="ai-header">
        <span>Нейросеть</span>
        {aiInfo?.configured && !showSettings && (
          <span className="ai-model" title={aiInfo.baseUrl}>
            {aiInfo.model}
          </span>
        )}
        <div className="spacer" />
        <button title="Настройки подключения" onClick={toggleSettings}>
          ⚙
        </button>
        <button title="Закрыть панель" onClick={() => setAiOpen(false)}>
          ✕
        </button>
      </header>

      {showSettings && (
        <div className="ai-settings">
          <label>
            Адрес API (OpenAI-совместимый)
            <input
              value={baseUrl}
              placeholder="https://api.openai.com/v1"
              onChange={(event) => setBaseUrl(event.target.value)}
            />
          </label>
          <label>
            Ключ API
            <input
              type="password"
              value={apiKey}
              placeholder={aiInfo?.apiKeySet ? "сохранён — оставьте пустым" : "sk-..."}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </label>
          <label>
            Модель
            <input
              value={model}
              placeholder="gpt-4o-mini"
              onChange={(event) => setModel(event.target.value)}
            />
          </label>
          {savingError && <div className="ai-error">{savingError}</div>}
          <div className="ai-actions">
            <button onClick={() => setShowSettings(false)}>Отмена</button>
            <button className="primary" onClick={() => void save()}>
              Сохранить
            </button>
          </div>
          <div className="ai-hint">
            Подойдёт OpenAI, OpenRouter или локальная Ollama
            (http://localhost:11434/v1). Ключ хранится только в настройках
            IDE: %APPDATA%\mc-ide\config\settings.json
          </div>
        </div>
      )}

      <div className="ai-messages">
        {aiMessages.length === 0 && !aiInfo?.configured && (
          <div className="ai-not-configured">
            Нейросеть не подключена. Укажите адрес API, ключ и модель —
            подойдёт OpenAI, OpenRouter или локальная Ollama.
            <button className="primary" onClick={openSettings}>
              Подключить нейросеть
            </button>
          </div>
        )}
        {aiMessages.length === 0 && aiInfo?.configured && (
          <div className="empty-hint">
            Спросите что-нибудь о проекте или вставьте код кнопкой ниже.
          </div>
        )}
        {aiMessages.map((message, index) => (
          <div key={index} className={`ai-msg ${message.role}`}>
            {message.text ||
              (aiStreaming && index === aiMessages.length - 1 ? "…" : " ")}
          </div>
        ))}
      </div>

      <div className="ai-attach">
        <button onClick={attachActiveFile} disabled={!activeFile} title="Вставить содержимое открытого файла в вопрос">
          Вставить активный файл
        </button>
      </div>

      <div className="ai-input-row">
        <textarea
          value={draft}
          rows={3}
          placeholder={
            lastIsAssistant && aiStreaming
              ? "Модель отвечает…"
              : "Вопрос модели. Ctrl+Enter — отправить"
          }
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              send();
            }
          }}
        />
        {aiStreaming ? (
          <button className="danger" onClick={() => void aiStop()}>
            Остановить
          </button>
        ) : (
          <button className="primary" onClick={send} disabled={!draft.trim()}>
            Отправить
          </button>
        )}
      </div>
    </div>
  );
}
