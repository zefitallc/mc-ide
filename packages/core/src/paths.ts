import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Пути, по которым IDE хранит свои данные. Всё вне системных каталогов,
 * чтобы не конфликтовать с JDK/Gradle, установленными в системе.
 */
export const paths = {
  /** Корень данных IDE: %APPDATA%/mc-ide */
  get root(): string {
    return join(appDataDir(), "mc-ide");
  },
  /** Загруженные дистрибутивы jdtls */
  get toolchains(): string {
    return join(paths.root, "toolchains");
  },
  /** JDK, скачанные IDE (Gradle сам их не тянет) */
  get jdks(): string {
    return join(paths.root, "jdks");
  },
  /** HTTP-кэш мета-эндпоинтов */
  get cache(): string {
    return join(paths.root, "cache");
  },
  /** Настройки IDE */
  get config(): string {
    return join(paths.root, "config");
  },
  /** Скачанные ядра серверов (Paper, Folia, Purpur) */
  get servers(): string {
    return join(paths.root, "servers");
  },
  /** Логи IDE */
  get logs(): string {
    return join(paths.root, "logs");
  },
  get configFile(): string {
    return join(paths.config, "settings.json");
  },
};

/** Создаёт все каталоги IDE. Идемпотентна. */
export function ensureAppDirs(): void {
  for (const dir of [
    paths.root,
    paths.toolchains,
    paths.jdks,
    paths.cache,
    paths.config,
    paths.logs,
    paths.servers,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
}

function appDataDir(): string {
  if (process.platform === "win32") {
    return process.env.APPDATA ?? join(homedir(), "AppData", "Roaming");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support");
  }
  return process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
}