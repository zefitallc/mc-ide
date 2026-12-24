/**
 * Панель управления локальным сервером плагинов.
 */
import { useEffect, useState } from "react";
import { useIdeStore } from "../store.js";
import { ToolbarIcon } from "./ToolbarIcon.js";

function formatSize(bytes: number): string {
  if (bytes < 1024) return bytes + " Б";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " КБ";
  return (bytes / (1024 * 1024)).toFixed(1) + " МБ";
}

export function ServerPanel({ onClose }: { onClose: () => void }) {
  const projectDir = useIdeStore((state) => state.projectDir);
  const serverRunning = useIdeStore((state) => state.serverRunning);
  const startServer = useIdeStore((state) => state.startServer);
  const stopServer = useIdeStore((state) => state.stopServer);
  const serverPlugins = useIdeStore((state) => state.serverPlugins);
  const loadServerPlugins = useIdeStore((state) => state.loadServerPlugins);
  const toggleServerPlugin = useIdeStore((state) => state.toggleServerPlugin);
  const copyPluginToServer = useIdeStore((state) => state.copyPluginToServer);
  const serverProps = useIdeStore((state) => state.serverProps);
  const loadServerProps = useIdeStore((state) => state.loadServerProps);
  const saveServerProps = useIdeStore((state) => state.saveServerProps);
  const openServerFolder = useIdeStore((state) => state.openServerFolder);

  const [autoBuild, setAutoBuild] = useState(true);
  const [propsText, setPropsText] = useState("");
  const [propsDirty, setPropsDirty] = useState(false);
  const [pluginFilter, setPluginFilter] = useState("");

  useEffect(() => {
    if (!projectDir) return;
    void (loadServerPlugins as any)?.();
    void (loadServerProps as any)?.();
  }, [projectDir, loadServerPlugins, loadServerProps]);

  useEffect(() => {
    const lines = Object.entries(serverProps)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    if (!propsDirty) {
      setPropsText(lines);
    }
  }, [serverProps, propsDirty]);

  const applyProps = async () => {
    const props: Record<string, string> = {};
    for (const line of propsText.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const idx = trimmed.indexOf("=");
      if (idx <= 0) continue;
      const key = trimmed.slice(0, idx).trim();
      const value = trimmed.slice(idx + 1).trim();
      props[key] = value;
    }
    await (saveServerProps as any)?.(props);
    setPropsDirty(false);
  };

  return (
    <div className="panel server-panel">
      <div className="panel-header">
        <span>Локальный сервер плагинов</span>
        <button onClick={onClose} title="Закрыть">
          ✕
        </button>
      </div>
      <div className="panel-body">
        <div className="server-section">
          <div className="server-row">
            <label>
              <input type="checkbox" checked={autoBuild} onChange={(e) => setAutoBuild(e.target.checked)} /> Автосборка перед запуском
            </label>
            {serverRunning ? (
              <button className="danger" onClick={() => void stopServer()}>
                <ToolbarIcon name="server-stop" /> Остановить
              </button>
            ) : (
              <button className="primary" onClick={() => void startServer({ autoBuild })}>
                <ToolbarIcon name="server" /> Запустить
              </button>
            )}
          </div>
          <div className="server-row">
            <button onClick={() => void (openServerFolder as any)?.()}>Открыть папку сервера</button>
            <button
              onClick={async () => {
                try {
                  const res: any = await (copyPluginToServer as any)?.();
                  if (res?.ok === false && res?.error) {
                    // store может уже показать уведомление, но на всякий случай
                  }
                } catch (e) {
                  // ошибка будет показана через store/уведомления
                }
              }}
            >
              Скопировать JAR плагина
            </button>
          </div>
        </div>

        <div className="server-section">
          <div className="server-section-title">Плагины (run/server/plugins)</div>
          <div className="server-row">
            <input placeholder="Фильтр по имени..." value={pluginFilter} onChange={(e) => setPluginFilter(e.target.value)} style={{ flex: 1 }} />
            <button onClick={() => void (loadServerPlugins as any)?.()}>Обновить</button>
          </div>
          {serverPlugins.length === 0 && <div className="server-hint">Плагинов нет</div>}
          <div className="server-list">
            {(serverPlugins as any[])
              .filter((p: any) => {
                const name = p.name || p.fileName?.replace(/\.jar\.disabled$/, "").replace(/\.jar$/, "");
                return (p.fileName || "").toLowerCase().includes(pluginFilter.toLowerCase()) || (name || "").toLowerCase().includes(pluginFilter.toLowerCase());
              })
              .map((p: any) => (
                <div key={p.fileName} className="server-plugin">
                  <span title={p.fileName} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span>{p.name || p.fileName?.replace(/\.jar\.disabled$/, "").replace(/\.jar$/, "")}</span>
                    <span style={{ fontSize: '10px', color: 'var(--text-faint)' }}>{formatSize(p.size || 0)}</span>
                  </span>
                  <label>
                    <input
                      type="checkbox"
                      checked={p.enabled}
                      onChange={(e) => void (toggleServerPlugin as any)?.(p.fileName, e.target.checked)}
                    />
                    {p.enabled ? "Включён" : "Выключен"}
                  </label>
                </div>
              ))}
          </div>
        </div>

        <div className="server-section">
          <div className="server-section-title">server.properties</div>
          <textarea
            className="server-props"
            value={propsText}
            onChange={(e) => {
              setPropsText(e.target.value);
              setPropsDirty(true);
            }}
            spellCheck={false}
          />
          <div className="server-row">
            <button onClick={() => void (loadServerProps as any)?.()}>Перезагрузить</button>
            <button onClick={() => void applyProps()} disabled={!propsDirty}>
              Сохранить
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
