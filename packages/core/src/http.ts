import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { paths } from "./paths.js";

export class HttpError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`HTTP ${status} для ${url}`);
    this.name = "HttpError";
  }
}

export type FetchOptions = {
  /** Сколько живёт кэш в миллисекундах. 0 — только использовать существующий. */
  ttlMs?: number;
  /** Имя файла кэша. По умолчанию — хэш URL. */
  cacheKey?: string;
  /** Таймаут запроса. */
  timeoutMs?: number;
};

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000; // 6 часов
const DEFAULT_TIMEOUT_MS = 20_000;

function cachePath(key: string): string {
  return join(paths.cache, `${key}.json`);
}

function cacheKeyFor(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 24);
}

async function readCache(key: string, ttlMs: number): Promise<string | null> {
  const file = cachePath(key);
  try {
    const info = await stat(file);
    if (ttlMs > 0 && Date.now() - info.mtimeMs > ttlMs) {
      return null;
    }
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

async function writeCache(key: string, body: string): Promise<void> {
  await mkdir(paths.cache, { recursive: true });
  await writeFile(cachePath(key), body, "utf8");
}

/** fetch с таймаутом и понятной ошибкой вместо сырого исключения. */
export async function httpGet(url: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "mc-ide", Accept: "*/*" },
      redirect: "follow",
    });
    if (!response.ok) {
      throw new HttpError(url, response.status);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

/** Скачивание бинарника. Возвращает ArrayBuffer. */
export async function httpGetBuffer(
  url: string,
  timeoutMs = 5 * 60 * 1000,
): Promise<ArrayBuffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "mc-ide" },
      redirect: "follow",
    });
    if (!response.ok) {
      throw new HttpError(url, response.status);
    }
    return await response.arrayBuffer();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Запрос с диск-кэшем. При сетевой ошибке отдаёт просроченный кэш,
 * если он есть — мета-эндпоинты нужны для открытия мастера, а рвать
 * интерфейс из-за сети не хочется.
 */
export async function cachedGet(url: string, options: FetchOptions = {}): Promise<string> {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const key = options.cacheKey ?? cacheKeyFor(url);

  const fresh = await readCache(key, ttlMs);
  if (fresh !== null) {
    return fresh;
  }

  let networkError: unknown = null;
  try {
    const body = await httpGet(url, options.timeoutMs);
    await writeCache(key, body);
    return body;
  } catch (error) {
    networkError = error;
  }

  const stale = await readCache(key, 0);
  if (stale !== null) {
    return stale;
  }
  throw networkError;
}

export async function cachedGetJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  const body = await cachedGet(url, options);
  return JSON.parse(body) as T;
}

/** Минимальный разбор Maven maven-metadata.xml: список версий. */
export function parseMavenMetadata(xml: string): {
  release: string | null;
  latest: string | null;
  versions: string[];
} {
  const pick = (tag: string): string | null => {
    const match = new RegExp(`<${tag}>([^<]+)</${tag}>`).exec(xml);
    return match?.[1] ?? null;
  };
  const versions = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]!);
  return { release: pick("release"), latest: pick("latest"), versions };
}

export function isUnstable(version: string): boolean {
  return /snapshot|alpha|beta|rc|\+build|\.dev\./i.test(version);
}

/** Последняя версия из списка, отбросив snapshot/alpha/beta/rc. */
export function latestStable(versions: string[]): string | null {
  const stable = versions.filter((v) => !isUnstable(v));
  return stable.length > 0 ? stable[stable.length - 1]! : null;
}

/**
 * Сравнение версий Maven: учитывает числовые сегменты и порядок
 * предрелизов (1.0.0-alpha.1 < 1.0.0).
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre = ""] = v.split("-", 2);
    return { nums: core!.split(".").map((n) => Number.parseInt(n, 10) || 0), pre: pre! };
  };
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.nums.length, pb.nums.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  if (pa.pre === pb.pre) {
    return 0;
  }
  if (pa.pre === "") {
    return 1;
  }
  if (pb.pre === "") {
    return -1;
  }
  return pa.pre < pb.pre ? -1 : 1;
}