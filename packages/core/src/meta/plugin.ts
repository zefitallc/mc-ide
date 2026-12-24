/**
 * Версии Minecraft и api-артефакты для серверных плагинов.
 *
 * Для каждого ядра берётся свой maven-metadata.xml из таблицы
 * PLUGIN_CORES: имя артефакта одновременно называет версию игры и
 * версию api. fill.papermc.io не участвует — java-версия и так известна
 * из java.ts, а статус поддержки версии для плагина не релевантен:
 * плагины пишут и под давно закрытые серверы.
 *
 * Имена артефактов бывают двух форм:
 *  - R0.x-SNAPSHOT: <версия>-R0.<N>-SNAPSHOT    (1.21.11-R0.1-SNAPSHOT)
 *  - build:         <версия>.build.<N>-<канал>  (26.2.build.131-stable)
 * Пререлизы (rc, pre), служебные сборки (-no-moonrise) и local-SNAPSHOT
 * шаблоны ниже не захватывают — в мастер они не попадают.
 */
import { cachedGet, parseMavenMetadata, compareVersions } from "../http.js";
import { gradleRuntimeJavaFor, javaVersionForGameVersion } from "../java.js";
import { PLUGIN_CORES, pluginMetadataUrl } from "../plugin-cores.js";
import type { LoaderVersionOption, PluginLoaderId, PluginToolchain } from "../types.js";

/** Регулярки разбора имён артефактов api. */
const RELEASE_PATTERN = /^(\d+\.\d+(?:\.\d+)?)-R0\.(\d+)-SNAPSHOT$/;
const BUILD_PATTERN = /^(\d+\.\d+(?:\.\d+)?)\.build\.(\d+)-(stable|beta|alpha|experimental)$/;

/**
 * Приоритет канала сборки: чем он выше, тем охотнее берём версию.
 * R0.x-SNAPSHOT — «обычный» релиз 1.x/26.x, равен stable.
 * experimental у Purpur — рабочий канал новых версий, не pre-релиз api,
 * поэтому он на уровне beta, а не alpha.
 */
const CHANNEL_RANK: Record<"stable" | "beta" | "alpha" | "experimental", number> = {
  stable: 3,
  beta: 2,
  experimental: 2,
  alpha: 1,
};

/** Одна подходящая версия api для конкретной версии игры. */
type Candidate = { version: string; rank: number; build: number };

/**
 * Горизонт Phase 0: 1.21.x и 26.x. Старые версии отсекаются не
 * прихотью — под них в java.ts нет точных java-версий, а плагин,
 * собранный под Java 21, не встанет на сервер под 17.
 */
function inScope(gameVersion: string): boolean {
  const [majorRaw = "", minorRaw = ""] = gameVersion.split(".");
  const major = Number.parseInt(majorRaw, 10);
  if (!Number.isFinite(major)) return false;
  if (major === 1) {
    return Number.parseInt(minorRaw, 10) >= 21;
  }
  return major >= 26;
}

function better(candidate: Candidate, current: Candidate | undefined): boolean {
  if (current === undefined) return true;
  if (candidate.rank !== current.rank) return candidate.rank > current.rank;
  return candidate.build > current.build;
}

/** Варианты в мастере создания для одного ядра: новые версии сверху. */
export async function fetchPluginOptions(
  loader: PluginLoaderId,
): Promise<LoaderVersionOption[]> {
  const core = PLUGIN_CORES[loader];
  const xml = await cachedGet(pluginMetadataUrl(core));
  const { versions } = parseMavenMetadata(xml);

  const best = new Map<string, Candidate>();
  for (const artifact of versions) {
    const release = RELEASE_PATTERN.exec(artifact);
    const build = BUILD_PATTERN.exec(artifact);
    let gameVersion: string;
    let candidate: Candidate;
    if (release) {
      gameVersion = release[1]!;
      // Номер ревизии решает ничью: у Spigot 1.21.11 есть и R0.1,
      // и R0.2 — берём более свежий.
      candidate = { version: artifact, rank: CHANNEL_RANK.stable, build: Number.parseInt(release[2]!, 10) };
    } else if (build) {
      gameVersion = build[1]!;
      const channel = build[3] as keyof typeof CHANNEL_RANK;
      candidate = { version: artifact, rank: CHANNEL_RANK[channel], build: Number.parseInt(build[2]!, 10) };
    } else {
      continue;
    }
    if (!inScope(gameVersion)) continue;
    if (better(candidate, best.get(gameVersion))) {
      best.set(gameVersion, candidate);
    }
  }

  // Плагин под игру с одной alpha-сборкой api не собираем: незакрытые
  // канальные версии — это pre-релизные api, которые ядро может ещё
  // переделать. R0.x-SNAPSHOT, stable, beta и experimental — годные.
  const toolchains: PluginToolchain[] = [...best.entries()]
    .filter(([, candidate]) => candidate.rank >= CHANNEL_RANK.beta)
    .map(([gameVersion, candidate]): PluginToolchain => {
      const javaVersion = javaVersionForGameVersion(gameVersion);
      return {
        loader,
        gameVersion,
        pluginApiVersion: candidate.version,
        javaVersion,
        // Простая Java-сборка: Gradle 9 держится на 25, как и в модах.
        gradleRuntimeJava: gradleRuntimeJavaFor(null),
      };
    });

  return toolchains
    .sort((a, b) => compareVersions(a.gameVersion, b.gameVersion))
    .reverse()
    .map((toolchain) => ({ toolchain, label: `${core.title} ${toolchain.gameVersion}` }));
}
