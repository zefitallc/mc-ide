/**
 * Проверка мета-эндпоинтов вживую. Запуск: node --experimental-strip-types
 * или через dist после сборки.
 */
import {
  ensureAppDirs,
  fetchFabricLoaderVersion,
  fetchLoomVersion,
  fetchModdevGradleVersion,
  fetchNeoForgeVersion,
  fetchLatestJdtlsRelease,
  fetchJdtlsMilestones,
  fetchLoaderOptions,
  fetchSupportedGameVersions,
  gameVersionFromNeoForge,
  javaVersionForGameVersion,
} from "../dist/index.js";

ensureAppDirs();

const line = (label: string, value: unknown) =>
  console.log(`${label.padEnd(28)} ${String(value)}`);

console.log("=== целочисленная арифметика версий ===");
for (const [neo, expected] of [
  ["21.11.45", "1.21.11"],
  ["26.1.2.112", "26.1"],
  ["20.4.251", "1.20.4"],
  ["21.1.252", "1.21.1"],
] as const) {
  const actual = gameVersionFromNeoForge(neo);
  console.log(
    `${neo.padEnd(14)} -> ${String(actual).padEnd(10)} ${actual === expected ? "OK" : `ОШИБКА, ждали ${expected}`}`,
  );
}

console.log("\n=== Java по версии игры ===");
for (const [game, expected] of [
  ["1.21.11", 21],
  ["26.1", 25],
  ["1.20.1", 17],
] as const) {
  const actual = javaVersionForGameVersion(game);
  console.log(
    `${game.padEnd(10)} -> Java ${actual} ${actual === expected ? "OK" : `ОШИБКА, ждали ${expected}`}`,
  );
}

console.log("\n=== сетевые эндпоинты ===");
try {
  line("Fabric loader:", await fetchFabricLoaderVersion());
  line("Fabric Loom:", await fetchLoomVersion());
  line("ModDevGradle:", await fetchModdevGradleVersion());
  line("NeoForge для 1.21.11:", await fetchNeoForgeVersion("1.21.11"));
  line("NeoForge для 26.1:", await fetchNeoForgeVersion("26.1"));

  const milestones = await fetchJdtlsMilestones();
  line("jdtls milestones:", `${milestones.length}, последние: ${milestones.slice(0, 3).map((m) => m.version).join(", ")}`);
  const jdtls = await fetchLatestJdtlsRelease();
  line("jdtls latest:", `${jdtls.version} (${jdtls.archiveName})`);

  console.log("\n=== версии игры с обоими лоадерами ===");
  const shared = await fetchSupportedGameVersions();
  line("count:", shared.length);
  line("первые:", shared.slice(0, 8).join(", "));

  console.log("\n=== варианты мастера ===");
  const fabric = await fetchLoaderOptions("fabric");
  line("Fabric:", `${fabric.length} вариантов`);
  for (const option of fabric.slice(0, 4)) {
    const t = option.toolchain;
    if (t.loader !== "fabric") continue;
    line(`  ${option.label}:`, `loom ${t.loomVersion}, api ${t.fabricApiVersion}, java ${t.javaVersion}`);
  }
  const neoForge = await fetchLoaderOptions("neoforge");
  line("NeoForge:", `${neoForge.length} вариантов`);
  for (const option of neoForge.slice(0, 4)) {
    const t = option.toolchain;
    if (t.loader !== "neoforge") continue;
    line(`  ${option.label}:`, `neo ${t.neoForgeVersion}, moddev ${t.moddevGradleVersion}, java ${t.javaVersion}`);
  }
} catch (error) {
  console.error("ОШИБКА:", error);
  process.exitCode = 1;
}