/**
 * Список недавно открытых проектов.
 *
 * Хранится в %APPDATA%/mc-ide/config/recent.json. Это единственное
 * состояние, ради которого IDE вообще что-то помнит между запусками:
 * всё остальное лежит в самих проектах.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { paths } from "@mc-ide/core";
import type { RecentProject } from "../shared/api.js";

export type { RecentProject };

const MAX_RECENT = 12;

function recentFile(): string {
  return join(paths.config, "recent.json");
}

export async function readRecent(): Promise<RecentProject[]> {
  try {
    const raw = await readFile(recentFile(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RecentProject[]) : [];
  } catch {
    return [];
  }
}

export async function addRecent(project: RecentProject): Promise<RecentProject[]> {
  const withoutDuplicate = (await readRecent()).filter((item) => item.path !== project.path);
  const updated = [project, ...withoutDuplicate].slice(0, MAX_RECENT);
  await writeFile(recentFile(), `${JSON.stringify(updated, null, 2)}\n`, "utf8");
  return updated;
}

export async function removeRecent(path: string): Promise<RecentProject[]> {
  const updated = (await readRecent()).filter((item) => item.path !== path);
  await writeFile(recentFile(), `${JSON.stringify(updated, null, 2)}\n`, "utf8");
  return updated;
}
