/**
 * Версии NeoForge и плагина ModDevGradle.
 *
 * Источник: maven.neoforged.net. Отдельного meta-эндпоинта с привязкой
 * к версиям Minecraft у NeoForge нет, поэтому связь выводится из самого
 * номера версии:
 *
 *   21.11.45  -> Minecraft 1.21.11
 *   26.1.2.112 -> Minecraft 26.1
 *
 * То есть номер NeoForge — это версия игры без ведущей "1.", после
 * которой идёт build-номер. Начиная с 26.x ведущая "1." исчезла сама.
 */
import { cachedGet, parseMavenMetadata, compareVersions, isUnstable } from "../http.js";

const NEOFORGE_MAVEN = "https://maven.neoforged.net/releases";
const NEOFORGE_GROUP = "net/neoforged";

export type NeoForgeRelease = {
  /** Полная версия NeoForge, например "21.11.45" */
  version: string;
  /** Версия Minecraft, например "1.21.11" */
  gameVersion: string;
  stable: boolean;
};

/**
 * Переводит номер NeoForge в версию Minecraft.
 * "21.11.45" -> "1.21.11"; "26.1.2.112" -> "26.1"
 */
export function gameVersionFromNeoForge(neoVersion: string): string | null {
  const parts = neoVersion.split(".");
  if (parts.length < 2) {
    return null;
  }
  const major = Number.parseInt(parts[0]!, 10);
  const minor = Number.parseInt(parts[1]!, 10);
  if (!Number.isFinite(major) || !Number.isFinite(minor)) {
    return null;
  }
  // До 25.x включительно версии Minecraft выглядят как 1.X.Y
  return major <= 21 ? `1.${major}.${minor}` : `${major}.${minor}`;
}

/** Все релизы NeoForge, новые сверху. */
export async function fetchNeoForgeReleases(): Promise<NeoForgeRelease[]> {
  const xml = await cachedGet(`${NEOFORGE_MAVEN}/${NEOFORGE_GROUP}/neoforge/maven-metadata.xml`);
  const { versions } = parseMavenMetadata(xml);
  const releases: NeoForgeRelease[] = [];
  for (const version of versions) {
    // Кандидаты на разрядку и выше — это технические сборки, не релизы
    if (/-(canary|beta|rc)/i.test(version)) {
      continue;
    }
    const gameVersion = gameVersionFromNeoForge(version);
    if (gameVersion === null) {
      continue;
    }
    releases.push({ version, gameVersion, stable: !isUnstable(version) });
  }
  return releases.sort((a, b) => compareVersions(b.version, a.version));
}

/** Последний стабильный NeoForge под указанную версию игры. */
export async function fetchNeoForgeVersion(gameVersion: string): Promise<string | null> {
  const releases = await fetchNeoForgeReleases();
  const match = releases.find((r) => r.gameVersion === gameVersion && r.stable);
  return match?.version ?? null;
}

/**
 * Последний релиз ModDevGradle.
 *
 * MDK версии 1.21.x и свежие сборки используют 2.x. На всякий случай
 * при отсутствии 2.x откатываемся на любой доступный релиз.
 */
export async function fetchModdevGradleVersion(): Promise<string> {
  const xml = await cachedGet(
    `${NEOFORGE_MAVEN}/${NEOFORGE_GROUP}/moddev-gradle/maven-metadata.xml`,
  );
  const { release, versions } = parseMavenMetadata(xml);
  if (release && !isUnstable(release)) {
    return release;
  }
  const stable = versions.filter((v) => !isUnstable(v)).sort(compareVersions);
  const best = stable[stable.length - 1];
  if (!best) {
    throw new Error("ModDevGradle: не найдено ни одной стабильной версии");
  }
  return best;
}

/** Все стабильные версии NeoForge, сгруппированные по версиям игры. */
export async function fetchNeoForgeGameVersions(): Promise<string[]> {
  const releases = await fetchNeoForgeReleases();
  const seen = new Set<string>();
  const result: string[] = [];
  for (const release of releases) {
    if (!release.stable || seen.has(release.gameVersion)) {
      continue;
    }
    seen.add(release.gameVersion);
    result.push(release.gameVersion);
  }
  return result;
}