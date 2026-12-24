/**
 * Сборка готовых тулчейнов для мастера создания проекта.
 *
 * Здесь склеиваются разные мета-эндпоинты в один список вариантов,
 * понятных пользователю: "Fabric 1.21.11", "NeoForge 26.1" и так далее.
 */
import {
  fetchFabricApiVersion,
  fetchFabricLoaderVersion,
  fetchGameVersions,
  fetchLoomVersion,
} from "./fabric.js";
import {
  fetchModdevGradleVersion,
  fetchNeoForgeGameVersions,
  fetchNeoForgeVersion,
} from "./neoforge.js";
import { gradleRuntimeJavaFor, javaVersionForGameVersion } from "../java.js";
import { compareVersions } from "../http.js";
import { datapackOptions } from "./datapack.js";
import { fetchPluginOptions } from "./plugin.js";
import type {
  FabricToolchain,
  LoaderId,
  LoaderVersionOption,
  NeoForgeToolchain,
  SandboxToolchain,
} from "../types.js";

/** Версии игры, под которые есть и Fabric, и NeoForge. */
export async function fetchSupportedGameVersions(): Promise<string[]> {
  const [fabric, neoForge] = await Promise.all([
    fetchGameVersions().catch(() => []),
    fetchNeoForgeGameVersions().catch(() => []),
  ]);
  const fabricVersions = new Set(fabric.map((v) => v.version));
  const shared = neoForge.filter((v) => fabricVersions.has(v));
  const both = shared.length > 0 ? shared : fabric.map((v) => v.version);
  return both.sort(compareVersions).reverse();
}

/** Варианты для выбранного типа проекта. */
export async function fetchLoaderOptions(loader: LoaderId): Promise<LoaderVersionOption[]> {
  switch (loader) {
    case "fabric":
      return await fetchFabricOptions();
    case "neoforge":
      return await fetchNeoForgeOptions();
    case "datapack":
      // Без сети: список версий лежит таблицей.
      return datapackOptions();
    case "sandbox":
      // Песочнице не нужны ни игра, ни загрузчик: вариант один, и он же
      // задаёт версию Java для компиляции и запуска.
      return sandboxOptions();
    case "paper":
    case "spigot":
    case "purpur":
    case "folia":
      return await fetchPluginOptions(loader);
  }
}

async function fetchFabricOptions(): Promise<LoaderVersionOption[]> {
  const gameVersions = (await fetchGameVersions()).map((v) => v.version);
  const [loaderVersion, loomVersion] = await Promise.all([
    fetchFabricLoaderVersion(),
    fetchLoomVersion(),
  ]);

  const toolchains = await Promise.all(
    gameVersions.map(async (gameVersion): Promise<FabricToolchain> => ({
      loader: "fabric",
      gameVersion,
      loaderVersion,
      loomVersion,
      fabricApiVersion: await fetchFabricApiVersion(gameVersion),
      javaVersion: javaVersionForGameVersion(gameVersion),
      gradleRuntimeJava: gradleRuntimeJavaFor(loomVersion),
    })),
  );

  return toolchains
    .filter((t) => t.fabricApiVersion !== null)
    .map((toolchain) => ({
      toolchain,
      label: `Fabric ${toolchain.gameVersion}`,
    }));
}

async function fetchNeoForgeOptions(): Promise<LoaderVersionOption[]> {
  const gameVersions = await fetchNeoForgeGameVersions();
  const moddevGradleVersion = await fetchModdevGradleVersion();

  const toolchains: NeoForgeToolchain[] = [];
  for (const gameVersion of gameVersions) {
    const neoForgeVersion = await fetchNeoForgeVersion(gameVersion);
    if (!neoForgeVersion) {
      continue;
    }
    toolchains.push({
      loader: "neoforge",
      gameVersion,
      neoForgeVersion,
      moddevGradleVersion,
      javaVersion: javaVersionForGameVersion(gameVersion),
      gradleRuntimeJava: gradleRuntimeJavaFor(null),
    });
  }

  return toolchains.map((toolchain) => ({
    toolchain,
    label: `NeoForge ${toolchain.gameVersion}`,
  }));
}

/**
 * Вариант песочницы: Java 21 — LTS, на ней же собираются плагины и моды
 * под 1.21.x, поэтому JDK почти наверняка уже скачана.
 */
function sandboxOptions(): LoaderVersionOption[] {
  const toolchain: SandboxToolchain = {
    loader: "sandbox",
    javaVersion: 21,
    gradleRuntimeJava: 21,
  };
  return [{ toolchain, label: "Java 21" }];
}