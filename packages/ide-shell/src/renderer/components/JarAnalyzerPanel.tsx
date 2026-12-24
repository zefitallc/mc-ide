/**
 * Панель анализа JAR: просмотр манифеста, классов, декомпиляция, создание аддона.
 */
import { useState } from "react";
import { call } from "../lib/bridge.js";
import { useIdeStore } from "../store.js";

type JarAnalysis = {
  jarPath: string;
  manifest?: Record<string, string>;
  pluginYml?: Record<string, unknown>;
  paperPluginYml?: Record<string, unknown>;
  fabricModJson?: Record<string, unknown>;
  neoforgeModsToml?: Record<string, unknown>;
  mainClass?: string | null;
  packages: string[];
  classes: string[];
  resources: string[];
};

export function JarAnalyzerPanel({ onClose }: { onClose: () => void }) {
  const projectDir = useIdeStore((state) => state.projectDir);
  const showNotice = useIdeStore((state) => state.showNotice);
  const openProject = useIdeStore((state) => state.openProject);

  const [jarPath, setJarPath] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<JarAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [decompiling, setDecompiling] = useState(false);
  const [scaffolding, setScaffolding] = useState(false);
  const [targetLoader, setTargetLoader] = useState<"paper" | "purpur" | "folia" | "fabric" | "neoforge">("paper");
  const [projectName, setProjectName] = useState("");
  const [downloadUrl, setDownloadUrl] = useState("");
  const [downloading, setDownloading] = useState(false);

  const pickJar = async () => {
    try {
      const res: any = await call("jar:pick");
      if (!res?.ok) {
        showNotice("error", res?.error ?? "Не удалось выбрать файл");
        return;
      }
      const picked = res.value;
      if (!picked) return;
      setJarPath(picked);
      await analyzeJar(picked);
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    }
  };

  const analyzeJar = async (path: string) => {
    setLoading(true);
    setAnalysis(null);
    try {
      const res: any = await call("jar:analyze", { jarPath: path });
      if (!res?.ok) {
        showNotice("error", res?.error ?? "Ошибка анализа");
        return;
      }
      setAnalysis(res.value as JarAnalysis);
      // Auto-suggest loader
      const a = res.value as JarAnalysis;
      if (a.fabricModJson) setTargetLoader("fabric");
      else if ((a as any).neoforgeModsToml) setTargetLoader("neoforge");
      else if (a.paperPluginYml || a.pluginYml) setTargetLoader("paper");
      if (!projectName && res.value?.jarPath) {
        const base = String(res.value.jarPath).split(/[\\/]/).pop()?.replace(/\.jar$/i, "") ?? "";
        setProjectName(base.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "addon-project");
      }
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  };

  const decompile = async () => {
    if (!jarPath) return;
    setDecompiling(true);
    try {
      const res: any = await call("jar:decompile", { jarPath, decompiler: "vineflower" });
      if (!res?.ok) {
        showNotice("error", res?.error ?? "Ошибка декомпиляции");
        return;
      }
      const out = (res.value as any)?.outDir;
      showNotice("info", out ? `Декомпиляция/распаковка завершена. Папка: ${out}` : "Декомпиляция/распаковка завершена. Результат в .mcide/external/");
      if (out) {
        try {
          await call("shell:openPath", { path: out });
        } catch {}
      }
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    } finally {
      setDecompiling(false);
    }
  };

  const downloadJar = async () => {
    if (!downloadUrl.trim()) {
      showNotice("error", "Укажите ссылку на JAR");
      return;
    }
    setDownloading(true);
    try {
      const res: any = await call("jar:download", { url: downloadUrl.trim() });
      if (!res?.ok) {
        showNotice("error", res?.error ?? "Ошибка скачивания");
        return;
      }
      const saved = (res.value as any)?.savedPath;
      showNotice("info", saved ? `Скачано: ${saved}` : "Скачано");
      if (saved) {
        setJarPath(saved);
        await analyzeJar(saved);
      }
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    } finally {
      setDownloading(false);
    }
  };

  const scaffold = async () => {
    if (!jarPath) return;
    setScaffolding(true);
    try {
      const res: any = await call("addon:scaffoldFromJar", {
        jarPath,
        targetLoader,
        projectName: projectName || undefined,
        projectDir: projectDir ?? undefined,
      });
      if (!res?.ok) {
        showNotice("error", res?.error ?? "Ошибка создания проекта");
        return;
      }
      const createdDir = (res.value as any)?.projectDir as string | undefined;
      showNotice("info", createdDir ? `Проект создан: ${createdDir}` : "Проект создан");
      if (createdDir) {
        void openProject(createdDir);
      }
    } catch (error) {
      showNotice("error", error instanceof Error ? error.message : String(error));
    } finally {
      setScaffolding(false);
    }
  };

  return (
    <div className="panel jar-analyzer">
      <div className="panel-header">
        <span>Анализ JAR / Скачать / Создание аддона</span>
        <button onClick={onClose} title="Закрыть">
          ✕
        </button>
      </div>
      <div className="panel-body">
        <div className="jar-actions">
          <button onClick={() => void pickJar()}>Выбрать .jar с диска</button>
          {jarPath && <span className="jar-path" title={jarPath}>{jarPath.split(/[\\/]/).pop()}</span>}
        </div>
        <div className="jar-section">
          <div className="jar-section-title">Скачать JAR</div>
          <div className="jar-row">
            <input placeholder="Прямая ссылка на .jar или с Modrinth" value={downloadUrl} onChange={(e) => setDownloadUrl(e.target.value)} style={{ flex: 1 }} />
            <button onClick={() => void downloadJar()} disabled={downloading}>{downloading ? "Скачивание..." : "Скачать"}</button>
          </div>
          <div style={{ fontSize: '11px', color: 'var(--text-faint)' }}>Поддерживается прямая загрузка по URL (также через Modrinth API)</div>
        </div>

        {loading && <div className="jar-section">Анализ...</div>}
        {analysis && (
          <>
            <div className="jar-section">
              <div className="jar-section-title">Манифест / дескрипторы</div>
              {analysis.pluginYml && <div>Найден plugin.yml/paper-plugin.yml</div>}
              {analysis.paperPluginYml && <div>Найден paper-plugin.yml</div>}
              {analysis.fabricModJson && <div>Найден fabric.mod.json (мод Fabric)</div>}
              {(analysis as any).neoforgeModsToml && <div>Найден neoforge.mods.toml / mods.toml (мод NeoForge)</div>}
              {analysis.mainClass && <div>Главный класс: {analysis.mainClass}</div>}
              {analysis.manifest && Object.keys(analysis.manifest).length > 0 && (
                <details>
                  <summary>MANIFEST.MF</summary>
                  <pre className="jar-pre">
                    {Object.entries(analysis.manifest)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join("\n")}
                  </pre>
                </details>
              )}
            </div>

            <div className="jar-section">
              <div className="jar-section-title">Содержимое</div>
              <div>Пакетов: {analysis.packages.length}, Классов: {analysis.classes.length}, Ресурсов: {analysis.resources.length}</div>
              <details>
                <summary>Пакеты</summary>
                <div className="jar-list">
                  {analysis.packages.slice(0, 200).map((p) => (
                    <div key={p}>{p}</div>
                  ))}
                  {analysis.packages.length > 200 && <div>... ещё {analysis.packages.length - 200}</div>}
                </div>
              </details>
              <details>
                <summary>Классы (первые 200)</summary>
                <div className="jar-list">
                  {analysis.classes.slice(0, 200).map((c) => (
                    <div key={c}>{c}</div>
                  ))}
                  {analysis.classes.length > 200 && <div>... ещё {analysis.classes.length - 200}</div>}
                </div>
              </details>
            </div>

            <div className="jar-section">
              <div className="jar-section-title">Действия</div>
              <button onClick={() => void decompile()} disabled={decompiling}>
                {decompiling ? "Декомпиляция..." : "Распаковать/декомпилировать в .mcide/external"}
              </button>
              <div style={{ fontSize: '11px', color: 'var(--text-faint)' }}>Пытается использовать Vineflower/CFR, иначе распаковывает классы/ресурсы. После завершения откроет папку</div>
            </div>

            <div className="jar-section">
              <div className="jar-section-title">Создать аддон-проект на основе JAR</div>
              <div className="jar-row">
                <label>Тип</label>
                <select value={targetLoader} onChange={(e) => setTargetLoader(e.target.value as any)}>
                  <option value="paper">Paper (плагин)</option>
                  <option value="purpur">Purpur (плагин)</option>
                  <option value="folia">Folia (плагин)</option>
                  <option value="fabric">Fabric (мод)</option>
                  <option value="neoforge">NeoForge (мод)</option>
                </select>
              </div>
              <div className="jar-row">
                <label>Имя проекта</label>
                <input value={projectName} onChange={(e) => setProjectName(e.target.value)} />
              </div>
              <button onClick={() => void scaffold()} disabled={scaffolding}>
                {scaffolding ? "Создание..." : "Создать проект аддона"}
              </button>
              <div style={{ fontSize: '11px', color: 'var(--text-faint)' }}>Поддерживает плагины и моды (Fabric/NeoForge)</div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
