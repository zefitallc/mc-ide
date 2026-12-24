/**
 * Скачивание серверных ядер для запуска плагинов в IDE.
 *
 * IDE скачивает ядро сама и кэширует в %APPDATA%/mc-ide/servers, как и
 * JDK: пользователю не нужно ничего ставить вручную. Поддерживаются
 * проекты Paper, Folia и Purpur:
 *  - Paper/Folia — PaperMC Fill API v3: массив сборок, новейшая первая,
 *    ссылка на jar в downloads."server:default".url;
 *  - Purpur — api.purpurmc.org: build из ответа /latest, jar по адресу
 *    /v2/purpur/<версия>/<build>/download.
 *  Spigot в списке нет: его ядро собирается из исходников через
 *  BuildTools, готового jar из официального источника нет.
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { paths } from "./paths.js";
import { cachedGetJson, httpGetBuffer } from "./http.js";

/** Ядра, которые IDE скачивает сама (assembly/обложка для isAutoServerLoader). */
export const AUTO_SERVER_LOADERS = ["paper", "folia", "purpur"] as const;

export type AutoServerLoader = (typeof AUTO_SERVER_LOADERS)[number];

export function isAutoServerLoader(
  loader: string | undefined | null,
): loader is AutoServerLoader {
  return (
    loader != null && (AUTO_SERVER_LOADERS as readonly string[]).includes(loader)
  );
}

/** Описание новейшей сборки ядра: откуда качать и под каким именем кэшировать. */
export type ServerJarBuild = {
  /** Номер сборки — часть имени кэша, чтобы при новой сборке качать заново. */
  build: string;
  /** Полный URL jar. */
  url: string;
  /** Имя файла в кэше IDE. */
  fileName: string;
};

type FillBuild = {
  id: number;
  downloads?: { "server:default"?: { url?: string; name?: string } };
};

async function paperFillBuild(
  loader: "paper" | "folia",
  gameVersion: string,
): Promise<ServerJarBuild> {
  const url = `https://fill.papermc.io/v3/projects/${loader}/versions/${gameVersion}/builds`;
  const builds = await cachedGetJson<FillBuild[]>(url);
  const latest = builds[0];
  const download = latest?.downloads?.["server:default"];
  if (latest == null || !download?.url) {
    throw new Error(`Нет готовых сборок ${loader} для ${gameVersion}.`);
  }
  return {
    build: String(latest.id),
    url: download.url,
    fileName:
      download.name ??
      `${loader}-${gameVersion}-${latest.id}.jar`,
  };
}

/**
 * Новейшая сборка ядра. Мета-запрос кэшируется самим http.ts (6 часов),
 * сам jar скачивается только при отсутствии нужной сборки в кэше.
 */
export async function resolveServerJar(
  loader: AutoServerLoader,
  gameVersion: string,
): Promise<ServerJarBuild> {
  if (loader === "paper" || loader === "folia") {
    return paperFillBuild(loader, gameVersion);
  }
  const metaUrl = `https://api.purpurmc.org/v2/purpur/${gameVersion}/latest`;
  const meta = await cachedGetJson<{ build?: string | number }>(metaUrl);
  if (meta.build == null) {
    throw new Error(`Нет готовых сборок Purpur для ${gameVersion}.`);
  }
  const build = String(meta.build);
  return {
    build,
    url: `https://api.purpurmc.org/v2/purpur/${gameVersion}/${build}/download`,
    fileName: `purpur-${gameVersion}-${build}.jar`,
  };
}

/** Результат подготовки ядра. */
export type ServerJarResult = {
  /** Путь к jar в кэше IDE. */
  jarPath: string;
  /** Скачали ли только что (false — уже был в кэше). */
  downloaded: boolean;
};

/**
 * Гарантирует наличие ядра в кэше IDE и возвращает путь к нему.
 * Кэш — %APPDATA%/mc-ide/servers/<loader>-<версия>-<сборка>.jar: jar
 * качается целиком во временный буфер и пишется атомарно, поэтому
 * обрывающийся загрузки не дают битых файлов.
 */
export async function ensureServerJar(
  loader: AutoServerLoader,
  gameVersion: string,
): Promise<ServerJarResult> {
  const info = await resolveServerJar(loader, gameVersion);
  await mkdir(paths.servers, { recursive: true });
  const jarPath = join(paths.servers, info.fileName);
  try {
    await stat(jarPath);
    return { jarPath, downloaded: false };
  } catch {
    // в кэше нет — качаем
  }
  const buffer = await httpGetBuffer(info.url);
  await writeFile(jarPath, Buffer.from(buffer));
  return { jarPath, downloaded: true };
}