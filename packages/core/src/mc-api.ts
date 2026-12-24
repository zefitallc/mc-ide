/**
 * Переименования классов Minecraft между версиями.
 *
 * Генератор обязан знать такие переименования, иначе он производит
 * проект, который не компилируется. Правило простое: класс переименован,
 * если новое имя впервые появилось в указанной версии.
 *
 * Замечание по ResourceLocation -> Identifier:
 * переименование произошло в 1.21.9. Для версий старше переименования
 * действует старое имя, поэтому проверка идёт по «версия >= 1.21.9».
 */

/**
 * Первая версия Minecraft с необфусцированным кодом.
 *
 * Начиная с неё:
 *  - Mojang больше не публикует официальные маппинги, потому что они
 *    не нужны: имена классов и методов в самой игре человекочитаемые
 *  - Fabric прекратил выпускать Yarn, Loom требует отсутствия mappings
 */
export const UNOBFUSCATED_FROM = "26.1";

/**
 * Нужны ли маппинги для этой версии игры.
 * false начиная с 26.1: код уже необфусцирован.
 */
export function needsMappings(gameVersion: string): boolean {
  const parts = gameVersion.split(".");
  const major = Number.parseInt(parts[0]!, 10);
  const minor = Number.parseInt(parts[1] ?? "0", 10);
  if (!Number.isFinite(major)) {
    return true;
  }
  // Старая нумерация 1.X.Y всегда обфусцирована
  if (major === 1) {
    return true;
  }
  // Новая нумерация: 26.1 — порог
  return major < 26 || (major === 26 && minor < 1);
}

/**
 * Переименования классов Minecraft по версиям.
 *
 * Порог задан minor-версией: переименования шли внутри ветки 1.21,
 * а не на новой мажорной. Таблица отсортирована по возрастанию порога.
 */
type RenameRule = {
  /** С какого major. Minor включительно класс называется newName. */
  sinceMinor: number;
  oldName: string;
  newName: string;
  /** Пакет после переименования. */
  newPackage: string;
  oldPackage: string;
};

const RULES: RenameRule[] = [
  {
    sinceMinor: 9,
    oldName: "ResourceLocation",
    newName: "Identifier",
    newPackage: "net.minecraft.resources",
    oldPackage: "net.minecraft.resources",
  },
];

/** Сравнение версии Minecraft с порогом вида "1.21.9". */
function gameVersionAtLeastMinor(version: string, atLeastMinor: number): boolean {
  const parts = version.split(".");
  const major = Number.parseInt(parts[0]!, 10);
  const minor = Number.parseInt(parts[1] ?? "0", 10);
  if (!Number.isFinite(major)) {
    return false;
  }
  // Старая нумерация 1.X.Y
  if (major === 1) {
    return minor >= atLeastMinor;
  }
  // Новая нумерация 26.X: переименования уже случились
  return true;
}

export type IdentifierRef = {
  className: string;
  packageName: string;
  /** Старое имя, если оно отличается. */
  deprecatedName: string | null;
};

/**
 * Имя класса, отвечающего за ResourceLocation в указанной версии игры.
 * В 1.21.9+ это net.minecraft.resources.Identifier.
 */
export function identifierRefFor(gameVersion: string): IdentifierRef {
  // Правила отсортированы по возрастанию порога, и берётся последнее
  // подходящее: при двух переименованиях решает самое позднее. Раньше
  // здесь стоял return внутри первого же шага цикла, из-за чего
  // таблица работала только своей первой строкой.
  let rule: RenameRule | null = null;
  for (const candidate of RULES) {
    if (gameVersionAtLeastMinor(gameVersion, candidate.sinceMinor)) {
      rule = candidate;
    }
  }
  if (rule === null) {
    return {
      className: "ResourceLocation",
      packageName: "net.minecraft.resources",
      deprecatedName: null,
    };
  }
  return {
    className: rule.newName,
    packageName: rule.newPackage,
    deprecatedName: rule.oldName === rule.newName ? null : rule.oldName,
  };
}