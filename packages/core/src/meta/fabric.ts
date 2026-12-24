/**
 * Версии Minecraft, загрузчиков и Fabric API.
 *
 * Источники:
 *  - версии игры и загрузчика — meta.fabricmc.net
 *  - версия Loom — maven.fabricmc.net
 *  - Fabric API — Modrinth API (fabric-api — единственный мод, который
 *    публикуется там под тысячи версий, и для него есть надёжный фильтр
 *    по game_versions/loaders)
 */
import { cachedGetJson, cachedGet, parseMavenMetadata, compareVersions } from "../http.js";
import type { FabricToolchain, GameVersion } from "../types.js";

const FABRIC_META = "https://meta.fabricmc.net/v2";
const FABRIC_MAVEN = "https://maven.fabricmc.net";
const MODRINTH = "https://api.modrinth.com/v2";

type FabricGameVersion = { version: string; stable: boolean };
type FabricLoaderVersion = { version: string; stable: boolean };

/** Стабильные версии игры, новые сверху. */
export async function fetchGameVersions(): Promise<GameVersion[]> {
  const raw = await cachedGetJson<FabricGameVersion[]>(`${FABRIC_META}/versions/game`);
  return raw
    .filter((v) => v.stable)
    .map((v) => ({ version: v.version, stable: true }));
}

/** Все версии игры, включая снапшоты. Для мастера по умолчанию нужны стабильные. */
export async function fetchAllGameVersions(): Promise<GameVersion[]> {
  const raw = await cachedGetJson<FabricGameVersion[]>(`${FABRIC_META}/versions/game`);
  return raw.map((v) => ({ version: v.version, stable: v.stable }));
}

/** Актуальный загрузчик Fabric. */
export async function fetchFabricLoaderVersion(): Promise<string> {
  const raw = await cachedGetJson<FabricLoaderVersion[]>(`${FABRIC_META}/versions/loader`);
  const stable = raw.filter((v) => v.stable);
  const best = stable[0] ?? raw[0];
  if (!best) {
    throw new Error("Fabric meta не вернул ни одной версии загрузчика");
  }
  return best.version;
}

/**
 * Актуальная релизная версия Loom.
 *
 * MDK Fabric-а прописывает 1.18-SNAPSHOT, но для генерируемых проектов
 * берём release: снапшотный Loom прилетает в проект при первом же
 * запуске Gradle и может внезапно сломать сборку через месяц.
 */
export async function fetchLoomVersion(): Promise<string> {
  const xml = await cachedGet(`${FABRIC_MAVEN}/net/fabricmc/fabric-loom/maven-metadata.xml`);
  const { release, versions } = parseMavenMetadata(xml);
  if (release) {
    return release;
  }
  const stable = versions.filter((v) => !v.includes("SNAPSHOT"));
  if (stable.length === 0) {
    throw new Error("Fabric Loom: не найдено ни одной стабильной версии");
  }
  return stable.sort(compareVersions)[stable.length - 1]!;
}

type ModrinthVersion = {
  version_number: string;
  game_versions: string[];
  loaders: string[];
};

/**
 * Последняя версия Fabric API под указанную версию игры.
 * null, если под эту версию Fabric API ещё не выпущен — тогда
 * проект создаём без зависимости на API.
 */
export async function fetchFabricApiVersion(gameVersion: string): Promise<string | null> {
  const url = `${MODRINTH}/project/fabric-api/version?game_versions=["${encodeURIComponent(gameVersion)}"]&loaders=["fabric"]`;
  let list: ModrinthVersion[];
  try {
    list = await cachedGetJson<ModrinthVersion[]>(url, { ttlMs: 6 * 60 * 60 * 1000 });
  } catch {
    return null;
  }
  if (!Array.isArray(list) || list.length === 0) {
    return null;
  }
  // Modrinth отдаёт новые версии первыми, но порядок не гарантирован —
  // сортируем по семантике, отбрасывая нестабильные.
  const stable = list.filter((v) => !/beta|alpha|rc|snapshot/i.test(v.version_number));
  const pool = stable.length > 0 ? stable : list;
  return pool.sort((a, b) => compareVersions(a.version_number, b.version_number))[
    pool.length - 1
  ]!.version_number;
}

export type { FabricToolchain };