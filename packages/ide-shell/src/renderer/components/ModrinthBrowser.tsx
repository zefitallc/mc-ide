/**
 * Встроенный браузер Modrinth с поиском, фильтрами, карточками, скриншотами.
 */
import { useEffect, useState } from "react";
import { call } from "../lib/bridge.js";
import { useIdeStore } from "../store.js";

type Hit = {
  project_id: string;
  slug: string;
  title: string;
  description: string;
  categories: string[];
  downloads: number;
  icon_url: string | null;
  author: string;
  gallery: string[];
  versions: string[];
};

type Project = any;
type Version = any;

const CATEGORIES = [
  { id: "fabric", label: "Fabric" },
  { id: "forge", label: "Forge" },
  { id: "neoforge", label: "NeoForge" },
  { id: "quilt", label: "Quilt" },
  { id: "bukkit", label: "Bukkit" },
  { id: "spigot", label: "Spigot" },
  { id: "paper", label: "Paper" },
  { id: "purpur", label: "Purpur" },
  { id: "folia", label: "Folia" },
];

const SORTS = [
  { id: "relevance", label: "По релевантности" },
  { id: "downloads", label: "По загрузкам" },
  { id: "follows", label: "По подписчикам" },
  { id: "newest", label: "Новинки" },
  { id: "updated", label: "Обновлённые" },
];

const PROXIES = [
  { id: "official", label: "Официальный (api.modrinth.com)", base: "https://api.modrinth.com/v2" },
  { id: "black", label: "modrinth.black (прокси)", base: "https://api.modrinth.black/v2" },
  { id: "custom", label: "Свой...", base: "" },
];

function formatNum(n: number) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
  if (n >= 1000) return (n / 1000).toFixed(1) + "K";
  return String(n);
}

export function ModrinthBrowser({ onClose, onDownloaded }: { onClose: () => void; onDownloaded?: (path: string) => void }) {
  const showNotice = useIdeStore((state) => state.showNotice);
  const openProjectStore = useIdeStore((state) => state.openProject);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [index, setIndex] = useState("relevance");
  const [selectedCats, setSelectedCats] = useState<string[]>([]);
  const [view, setView] = useState<"list" | "project">("list");
  const [project, setProject] = useState<Project | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [loadingProject, setLoadingProject] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [creatingAddon, setCreatingAddon] = useState<string | null>(null);
  const [proxy, setProxy] = useState("black");
  const [customBase, setCustomBase] = useState("");
  const limit = 20;

  useEffect(() => {
    const apply = async () => {
      if (proxy === "custom") {
        if (customBase.trim()) {
          await call("modrinth:setApiBase", { base: customBase.trim() });
        }
      } else {
        const p = PROXIES.find((x) => x.id === proxy);
        if (p && p.base) await call("modrinth:setApiBase", { base: p.base });
      }
    };
    void apply();
  }, [proxy, customBase]);

  const search = async (newOffset = 0) => {
    setLoading(true);
    try {
      const facets: any[] = [];
      if (selectedCats.length > 0) {
        facets.push(selectedCats.map((c) => ["categories:" + c]));
      }
      const res: any = await call("modrinth:search", {
        query: query.trim() || undefined,
        facets: facets.length > 0 ? JSON.stringify(facets) : undefined,
        index,
        offset: newOffset,
        limit,
      });
      if (!res?.ok) {
        showNotice("error", res?.error ?? "Ошибка поиска Modrinth");
        return;
      }
      const data = res.value;
      setHits(data.hits || []);
      setTotal(data.total_hits || 0);
      setOffset(data.offset || 0);
    } catch (e) {
      showNotice("error", e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void search(0);
  }, [index, selectedCats.join(",")]);

  const openProject = async (hit: Hit) => {
    setView("project");
    setLoadingProject(true);
    setProject(null);
    setVersions([]);
    try {
      const pRes: any = await call("modrinth:getProject", { idOrSlug: hit.slug });
      const vRes: any = await call("modrinth:getVersions", { idOrSlug: hit.slug });
      if (pRes?.ok) setProject(pRes.value);
      if (vRes?.ok) setVersions(vRes.value || []);
    } catch (e) {
      showNotice("error", e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingProject(false);
    }
  };

  const download = async (versionId: string) => {
    setDownloading(versionId);
    try {
      const res: any = await call("modrinth:downloadVersion", { versionId });
      if (!res?.ok) {
        showNotice("error", res?.error ?? "Ошибка скачивания");
        return;
      }
      const saved = res.value?.savedPath;
      showNotice("info", saved ? `Скачано: ${saved}` : "Скачано");
      if (saved && onDownloaded) onDownloaded(saved);
    } catch (e) {
      showNotice("error", e instanceof Error ? e.message : String(e));
    } finally {
      setDownloading(null);
    }
  };

  const createAddon = async (versionId: string) => {
    setCreatingAddon(versionId);
    try {
      const res: any = await call("modrinth:createAddonFromVersion", { versionId });
      if (!res?.ok) {
        showNotice("error", res?.error ?? "Ошибка создания аддона");
        return;
      }
      const dir = res.value?.projectDir;
      showNotice("info", dir ? `Аддон-проект создан: ${dir}` : "Аддон-проект создан");
      if (dir && openProjectStore) {
        void openProjectStore(dir);
        onClose();
      }
    } catch (e) {
      showNotice("error", e instanceof Error ? e.message : String(e));
    } finally {
      setCreatingAddon(null);
    }
  };

  const toggleCat = (id: string) => {
    setSelectedCats((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]));
  };

  return (
    <div className="panel modrinth-browser">
      <div className="panel-header">
        <span>Библиотека Modrinth</span>
        <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
          {view === "project" && (
            <button onClick={() => setView("list")} title="Назад к поиску">
              ← Назад
            </button>
          )}
          <button onClick={onClose} title="Закрыть">
            ✕
          </button>
        </div>
      </div>
      <div className="panel-body">
        {view === "list" && (
          <>
            <div className="modrinth-search-row">
              <input
                placeholder="Поиск плагинов, модов..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void search(0);
                }}
                style={{ flex: 1 }}
              />
              <button onClick={() => void search(0)}>Найти</button>
              <select value={index} onChange={(e) => setIndex(e.target.value)}>
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="modrinth-search-row">
              <span style={{ fontSize: "11px", color: "var(--text-faint)" }}>Прокси API:</span>
              <select value={proxy} onChange={(e) => setProxy(e.target.value)}>
                {PROXIES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              {proxy === "custom" && <input placeholder="https://example.com/v2" value={customBase} onChange={(e) => setCustomBase(e.target.value)} style={{ flex: 1 }} />}
            </div>
            <div className="modrinth-cats">
              {CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  className={selectedCats.includes(c.id) ? "toggled" : ""}
                  onClick={() => toggleCat(c.id)}
                  title={c.label}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <div className="modrinth-stats">
              Найдено: {total.toLocaleString()} {loading && "• Загрузка..."}
            </div>
            <div className="modrinth-list">
              {hits.map((hit) => (
                <div key={hit.project_id} className="modrinth-card" onClick={() => void openProject(hit)}>
                  <div className="modrinth-card-icon">
                    {hit.icon_url ? <img src={hit.icon_url} alt="" /> : <div className="modrinth-placeholder">M</div>}
                  </div>
                  <div className="modrinth-card-body">
                    <div className="modrinth-card-title">{hit.title}</div>
                    <div className="modrinth-card-desc">{hit.description}</div>
                    <div className="modrinth-card-meta">
                      <span>⬇ {formatNum(hit.downloads)}</span>
                      <span>👤 {hit.author}</span>
                      {hit.versions?.slice(0, 3).map((v) => (
                        <span key={v} className="modrinth-tag">
                          {v}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {total > limit && (
              <div className="modrinth-pagination">
                <button disabled={offset === 0 || loading} onClick={() => void search(Math.max(0, offset - limit))}>
                  ← Назад
                </button>
                <span>
                  {(offset / limit + 1).toFixed(0)} / {Math.ceil(total / limit).toFixed(0)}
                </span>
                <button disabled={offset + limit >= total || loading} onClick={() => void search(offset + limit)}>
                  Далее →
                </button>
              </div>
            )}
          </>
        )}
        {view === "project" && (
          <div className="modrinth-project">
            {loadingProject && <div>Загрузка...</div>}
            {project && (
              <>
                <div className="modrinth-project-header">
                  <div className="modrinth-project-icon">
                    {project.icon_url ? <img src={project.icon_url} alt="" /> : <div className="modrinth-placeholder">M</div>}
                  </div>
                  <div className="modrinth-project-info">
                    <div className="modrinth-project-title">{project.title}</div>
                    <div className="modrinth-project-desc">{project.description}</div>
                    <div className="modrinth-project-meta">
                      <span>⬇ {formatNum(project.downloads)}</span>
                      <span>★ {formatNum(project.follows)}</span>
                      <span>Лицензия: {project.license?.name || "-"}</span>
                    </div>
                    <div className="modrinth-project-cats">
                      {(project.categories || []).map((c: string) => (
                        <span key={c} className="modrinth-tag">
                          {c}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                {project.gallery && project.gallery.length > 0 && (
                  <div className="modrinth-gallery">
                    {project.gallery.slice(0, 6).map((g: any, i: number) => (
                      <a key={i} href={g.url} target="_blank" rel="noreferrer" className="modrinth-gallery-item">
                        <img src={g.url} alt={g.title || ""} />
                      </a>
                    ))}
                  </div>
                )}
                <div className="modrinth-versions">
                  <div className="modrinth-section-title">Версии</div>
                  {versions.slice(0, 50).map((v: Version) => (
                    <div key={v.id} className="modrinth-version">
                      <div className="modrinth-version-info">
                        <div className="modrinth-version-name">{v.name || v.version_number}</div>
                        <div className="modrinth-version-meta">
                          <span>{v.version_number}</span>
                          <span>{(v.loaders || []).join(", ")}</span>
                          <span>{(v.game_versions || []).slice(0, 3).join(", ")}</span>
                          <span>⬇ {formatNum(v.downloads)}</span>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: "4px" }}>
                        <button disabled={downloading === v.id} onClick={() => void download(v.id)}>
                          {downloading === v.id ? "Скачивание..." : "Скачать JAR"}
                        </button>
                        <button className="primary" disabled={creatingAddon === v.id} onClick={() => void createAddon(v.id)}>
                          {creatingAddon === v.id ? "Создание..." : "Аддон"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
