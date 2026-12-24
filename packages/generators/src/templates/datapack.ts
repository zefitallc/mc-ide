/**
 * Генератор датапака.
 *
 * Датапак — не Gradle-проект: это папка, которую игра читает напрямую.
 * Java, обёртки и сборки здесь нет по определению, и createProject
 * пропускает для датапака все шаги, связанные с Gradle.
 *
 * Папки данных с 1.21 (формат 48) — единственное число (function,
 * recipe, advancement), и все поддерживаемые версии младше 1.21.
 * Формат ≥82 (1.21.9+) требует min_format/max_format вместо
 * pack_format — граница лежит в core как RANGE_FORMAT_MIN.
 */
import { RANGE_FORMAT_MIN, type DatapackToolchain } from "@mc-ide/core";
import { readme, type GeneratedFile, type ProjectTemplateContext } from "../common.js";

export function datapackFiles(ctx: ProjectTemplateContext): GeneratedFile[] {
  return [
    { path: "pack.mcmeta", content: packMcmeta(ctx) },
    {
      path: `data/${ctx.modId}/function/load.mcfunction`,
      content: loadFunction(ctx),
    },
    {
      path: "data/minecraft/tags/function/load.json",
      content: loadTag(ctx),
    },
    { path: "README.md", content: readme(ctx) },
  ];
}

/**
 * pack.mcmeta.
 *
 * Описание — текстовый компонент, и простая строка ему не противоречит.
 * pack_format пишем только для старых форматов: на 1.21.9+ он
 * deprecated и, если пакет не рассчитан на старые версии, его включение
 * прямо запрещено спецификацией.
 */
function packMcmeta(ctx: ProjectTemplateContext): string {
  const toolchain = ctx.toolchain as DatapackToolchain;
  const pack: Record<string, unknown> = {
    description: `Датапак «${ctx.name}» — создан в mc-ide`,
  };
  if (toolchain.packFormat >= RANGE_FORMAT_MIN) {
    // minor > 0 → пара [major, minor]; целая версия формата → просто число.
    const value =
      toolchain.packFormatMinor > 0
        ? [toolchain.packFormat, toolchain.packFormatMinor]
        : toolchain.packFormat;
    pack.min_format = value;
    pack.max_format = value;
  } else {
    pack.pack_format = toolchain.packFormat;
  }
  return `${JSON.stringify({ pack }, null, 2)}\n`;
}

/** Точка входа: функция из тега #minecraft:load. */
function loadFunction(ctx: ProjectTemplateContext): string {
  // Название — произвольный текст: переносы строк сломали бы mcfunction.
  const line = ctx.name.replace(/[\r\n]+/g, " ").trim();
  return [
    "# Выполняется при загрузке мира — точка входа датапака.",
    `say ${line} загружен`,
    "",
  ].join("\n");
}

/** Тег #minecraft:load, добавляющий нашу функцию в вызов при старте. */
function loadTag(ctx: ProjectTemplateContext): string {
  return `${JSON.stringify({ values: [`${ctx.modId}:load`] }, null, 2)}\n`;
}
