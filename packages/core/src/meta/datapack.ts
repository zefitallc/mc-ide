/**
 * Версии Minecraft, под которые умеет создавать датапаки, и их форматы.
 *
 * Источник — minecraft.wiki/w/Pack_format. Таблица лежит здесь статикой
 * намеренно: формат пакета привязан к версии игры и не меняется со
 * временем, а сети для датапака в мастере не требуется вовсе — список
 * версий должен открываться и офлайн. Версии, для которых формата
 * в таблице нет, в мастер не попадают: угадывать его нельзя, пакет с
 * неверным форматом игра просто не подхватит.
 *
 * С версии 1.21.9 (формат 82+) pack.mcmeta использует min_format и
 * max_format вместо pack_format — см. packMcmetaFields в генераторе.
 */
import { compareVersions } from "../http.js";
import type { DatapackToolchain, LoaderVersionOption } from "../types.js";

/** Формат пакета данных: основная и минорная части, например 94.1. */
export interface PackFormat {
  major: number;
  minor: number;
}

const PACK_FORMAT_BY_GAME_VERSION: Record<string, PackFormat> = {
  "1.21": { major: 48, minor: 0 },
  "1.21.1": { major: 48, minor: 0 },
  "1.21.2": { major: 57, minor: 0 },
  "1.21.3": { major: 57, minor: 0 },
  "1.21.4": { major: 61, minor: 0 },
  "1.21.5": { major: 71, minor: 0 },
  "1.21.6": { major: 80, minor: 0 },
  "1.21.7": { major: 81, minor: 0 },
  "1.21.8": { major: 81, minor: 0 },
  "1.21.9": { major: 88, minor: 0 },
  "1.21.10": { major: 88, minor: 0 },
  "1.21.11": { major: 94, minor: 1 },
  // Диапазон 26.1–26.1.2 шаблон вики держит одной строкой — формат у всех трёх один.
  "26.1": { major: 101, minor: 1 },
  "26.1.1": { major: 101, minor: 1 },
  "26.1.2": { major: 101, minor: 1 },
  "26.2": { major: 107, minor: 1 },
  "26.3": { major: 121, minor: 0 },
};

/**
 * С этой границы (1.21.9) в pack.mcmeta обязательны min_format/max_format,
 * а pack_format становится deprecated: его можно писать только вместе
 * с поддержкой старых форматов (< 82), то есть когда пакет рассчитан
 * и на старые версии игры. Мы же пишем пакет под одну конкретную версию.
 */
export const RANGE_FORMAT_MIN = 82;

/** Формат пакета для версии игры, null если неизвестен. */
export function packFormatFor(gameVersion: string): PackFormat | null {
  return PACK_FORMAT_BY_GAME_VERSION[gameVersion] ?? null;
}

/** Варианты в мастере создания: все известные версии, новые сверху. */
export function datapackOptions(): LoaderVersionOption[] {
  return Object.entries(PACK_FORMAT_BY_GAME_VERSION)
    .sort(([a], [b]) => compareVersions(a, b))
    .reverse()
    .map(([gameVersion, format]): LoaderVersionOption => {
      const toolchain: DatapackToolchain = {
        loader: "datapack",
        gameVersion,
        packFormat: format.major,
        packFormatMinor: format.minor,
      };
      return { toolchain, label: `Датапак ${gameVersion}` };
    });
}
