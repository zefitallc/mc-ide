/**
 * Таблица серверных ядер, под которые IDE создаёт плагины.
 *
 * Единственный источник координат api: и мета-файл (какую версию
 * показать в мастере), и генератор (что написать в build.gradle)
 * читают отсюда. Дублирование между ними означало бы, что мастер
 * может предложить версию, которую сборка не найдёт.
 *
 * Все URL проверены живыми запросами к maven-metadata.xml, а
 * разрешимость зависимостей — сквозной сборкой generate-check --build.
 */
import type { PluginLoaderId } from "./types.js";

/** Одно ядро: где лежит api и как оно называется в maven. */
export interface PluginCoreSpec {
  /** Человекочитаемое имя ядра, например «Paper». */
  title: string;
  /** maven group артефакта api, например io.papermc.paper. */
  group: string;
  /** maven artifact, например paper-api. */
  artifact: string;
  /** URL репозитория для build.gradle (со слэшем на конце). */
  repositoryUrl: string;
  /** Имя репозитория в build.gradle — косметика, но оно не должно быть дублем. */
  repositoryName: string;
}

export const PLUGIN_CORES: Record<PluginLoaderId, PluginCoreSpec> = {
  paper: {
    title: "Paper",
    group: "io.papermc.paper",
    artifact: "paper-api",
    repositoryUrl: "https://repo.papermc.io/repository/maven-public/",
    repositoryName: "PaperMC",
  },
  spigot: {
    title: "Spigot",
    group: "org.spigotmc",
    artifact: "spigot-api",
    repositoryUrl: "https://hub.spigotmc.org/nexus/content/repositories/snapshots/",
    repositoryName: "SpigotMC",
  },
  purpur: {
    title: "Purpur",
    group: "org.purpurmc.purpur",
    artifact: "purpur-api",
    repositoryUrl: "https://repo.purpurmc.org/snapshots/",
    repositoryName: "PurpurMC",
  },
  folia: {
    title: "Folia",
    group: "dev.folia",
    artifact: "folia-api",
    repositoryUrl: "https://repo.papermc.io/repository/maven-public/",
    repositoryName: "PaperMC",
  },
};

/** maven-metadata.xml артефакта api ядра — откуда берётся список версий. */
export function pluginMetadataUrl(core: PluginCoreSpec): string {
  const groupPath = core.group.split(".").join("/");
  return `${core.repositoryUrl}${groupPath}/${core.artifact}/maven-metadata.xml`;
}
