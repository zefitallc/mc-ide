/**
 * Разделение двух разных версий Java, которые легко спутать.
 *
 * 1. javaVersion — версия, под которую компилируется мод. Это то, что
 *    увидит игрок: Minecraft 1.21.x работает на Java 21, поэтому мод
 *    тоже должен быть собран под 21.
 *
 * 2. gradleRuntimeJava — версия JVM, на которой запускается сам Gradle
 *    и плагины загрузчика. Loom 1.18.x собран под Java 25, поэтому
 *    даже проект под 1.21.11 нужно собирать на JDK 25.
 *
 * Путаница этих двух величин — самая частая ошибка при первом запуске
 * Gradle в моддинге: "Dependency requires at least JVM runtime version 25"
 * при системной Java 21.
 */

const JAVA_VERSION_BY_GAME_VERSION: Record<string, number> = {
  "1.20.1": 17,
  "1.20.4": 21,
  "1.20.6": 21,
  "1.21": 21,
  "1.21.1": 21,
  "1.21.4": 21,
  "1.21.8": 21,
  "1.21.11": 21,
  "26.1": 25,
  "26.2": 25,
  "26.3": 25,
};

export const DEFAULT_JAVA_VERSION = 21;

/** Компилируем мод под ту же Java, на которой работает сама игра. */
export function javaVersionForGameVersion(gameVersion: string): number {
  const known = JAVA_VERSION_BY_GAME_VERSION[gameVersion];
  if (known !== undefined) {
    return known;
  }
  const major = Number.parseInt(gameVersion.split(".")[0]!, 10);
  if (!Number.isFinite(major)) {
    return DEFAULT_JAVA_VERSION;
  }
  if (major === 1) {
    return DEFAULT_JAVA_VERSION;
  }
  return major >= 26 ? 25 : DEFAULT_JAVA_VERSION;
}

/**
 * Минимальная JVM для запуска Gradle.
 *
 * Зависит от версии плагина загрузчика, а не только от версии игры:
 *  - Fabric: Loom 1.14+ требует Java 21, Loom 1.18+ — Java 25, причём
 *    независимо от версии Minecraft в проекте
 *  - NeoForge: ModDevGradle 2.x собран под Java 25
 */
export function gradleRuntimeJavaFor(loomVersion: string | null): number {
  if (loomVersion === null) {
    // NeoForge: ModDevGradle 2.0.x требует Java 25 для Gradle и его воркеров.
    return 25;
  }
  const parts = loomVersion.split(".");
  const major = Number.parseInt(parts[0]!, 10);
  const minor = Number.parseInt(parts[1] ?? "0", 10);
  if (!Number.isFinite(major)) {
    return 25;
  }
  if (major > 1) {
    return 25;
  }
  if (minor >= 18) {
    return 25;
  }
  if (minor >= 14) {
    return 21;
  }
  return 17;
}
