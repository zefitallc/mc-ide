/**
 * Клиент Modrinth API для встроенного браузера библиотеки.
 */
import https from "node:https";
import { app } from "electron";

let apiBase = process.env.MC_IDE_MODRINTH_API || "https://api.modrinth.com/v2";

/** User-Agent с реальной версией приложения, а не зашитой строкой. */
function userAgent(): string {
  try {
    return `mc-ide/${app.getVersion()}`;
  } catch {
    return "mc-ide";
  }
}

export function setModrinthApiBase(base: string) {
  if (!base) return;
  apiBase = base.endsWith("/v2") ? base : base.replace(/\/$/, "") + "/v2";
}

export function getModrinthApiBase() {
  return apiBase;
}

function request<T>(path: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const url = `${apiBase}${path}`;
    const req = https.get(
      url,
      {
        headers: {
          "User-Agent": userAgent(),
          Accept: "application/json",
        },
      },
      (res) => {
        let data = "";
        res.on("data", (d) => (data += d));
        res.on("end", () => {
          if (res.statusCode && res.statusCode >= 400) {
            reject(new Error(`Modrinth API: ${res.statusCode} ${data.slice(0, 200)}`));
            return;
          }
          try {
            resolve(JSON.parse(data) as T);
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(15000, () => {
      req.destroy(new Error("Таймаут запроса к Modrinth"));
    });
  });
}

export type ModrinthSearchResult = {
  hits: Array<{
    project_id: string;
    slug: string;
    title: string;
    description: string;
    categories: string[];
    client_side: string;
    server_side: string;
    downloads: number;
    follows: number;
    icon_url: string | null;
    author: string;
    display_categories: string[];
    versions: string[];
    latest_version: string | null;
    license: string | null;
    gallery: string[];
    featured_gallery: string | null;
    color: number | null;
  }>;
  offset: number;
  limit: number;
  total_hits: number;
};

export type ModrinthProject = {
  id: string;
  slug: string;
  title: string;
  description: string;
  body: string;
  categories: string[];
  client_side: string;
  server_side: string;
  downloads: number;
  follows: number;
  icon_url: string | null;
  author: string;
  team: string;
  published: string;
  updated: string;
  approved: string;
  status: string;
  license: { id: string; name: string; url: string | null };
  gallery: Array<{
    url: string;
    featured: boolean;
    title: string | null;
    description: string | null;
    created: string;
    ordering: number;
  }>;
  versions: string[];
  loaders: string[];
  game_versions: string[];
};

export type ModrinthVersion = {
  id: string;
  project_id: string;
  author_id: string;
  featured: boolean;
  name: string;
  version_number: string;
  changelog: string | null;
  dependencies: any[];
  game_versions: string[];
  version_type: string;
  loaders: string[];
  featured_gallery: string | null;
  date_published: string;
  downloads: number;
  files: Array<{
    hashes: { sha512: string; sha1: string };
    url: string;
    filename: string;
    primary: boolean;
    size: number;
    file_type: string | null;
  }>;
};

export async function searchProjects(params: {
  query?: string;
  facets?: string;
  index?: string;
  offset?: number;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params.query) qs.set("query", params.query);
  if (params.facets) qs.set("facets", params.facets);
  if (params.index) qs.set("index", params.index);
  if (params.offset !== undefined) qs.set("offset", String(params.offset));
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  else qs.set("limit", "20");
  return request<ModrinthSearchResult>(`/search?${qs.toString()}`);
}

export async function getProject(idOrSlug: string) {
  return request<ModrinthProject>(`/project/${encodeURIComponent(idOrSlug)}`);
}

export async function getProjectVersions(idOrSlug: string) {
  return request<ModrinthVersion[]>(`/project/${encodeURIComponent(idOrSlug)}/version`);
}

export async function getVersion(versionId: string) {
  return request<ModrinthVersion>(`/version/${encodeURIComponent(versionId)}`);
}
