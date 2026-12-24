/**
 * Настройки оформления приложения.
 *
 * Лежат в общем с нейросетью файле %APPDATA%/mc-ide/config/settings.json:
 * файл один на всё, что IDE помнит о себе, и разводить его на две
 * части незачем. Главный процесс отдаёт наружу только оформление —
 * ключ API нейросети renderer видеть не должен, поэтому файл
 * читается целиком, а в интерфейс уходит отфильтрованный кусок.
 *
 * Пользователь может править тот же файл руками: свои темы лежат в
 * поле `themes` и состоят из обычных CSS-переменных интерфейса.
 * Всё, что не прошло проверку, молча игнорируется — битый JSON или
 * опечатка в ключе не должны мешать приложению запуститься.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { shell } from "electron";
import { paths } from "@mc-ide/core";
import {
  BUILTIN_THEMES,
  THEME_TOKEN_NAMES,
  type AppSettings,
  type CustomTheme,
  type SettingsPatch,
} from "../shared/api.js";

/** Цвет в CSS-виде: #rgb, #rrggbb или #rrggbbaa. */
const COLOR = /^#[0-9a-fA-F]{3,8}$/;

const TOKEN_NAMES = new Set(THEME_TOKEN_NAMES);
const BUILTIN_IDS = new Set(BUILTIN_THEMES.map((theme) => theme.id));

/** Читает весь файл настроек. Битый JSON — пустой объект, а не отказ. */
async function readFile_(): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(paths.configFile, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function writeFile_(data: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(paths.configFile), { recursive: true });
  await writeFile(paths.configFile, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

/** Текст, обрезанный до разумной длины: файл настроек читает человек. */
function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** Токены своей темы: только известные переменные и только цвета. */
function tokens(value: unknown): Record<string, string> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [name, raw] of Object.entries(value as Record<string, unknown>)) {
    const color = text(raw);
    if (TOKEN_NAMES.has(name) && color !== null && COLOR.test(color)) {
      result[name] = color;
    }
  }
  return result;
}

/** Свои темы из файла. Незавершённая тема без токенов бесполезна. */
function themes(value: unknown): Record<string, CustomTheme> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, CustomTheme> = {};
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const theme: CustomTheme = { tokens: tokens(entry.tokens) };
    const parsedTokens = theme.tokens ?? {};
    const label = text(entry.label);
    if (label !== null) theme.label = label;
    if (entry.base === "light" || entry.base === "dark") theme.base = entry.base;
    if (Object.keys(parsedTokens).length > 0) {
      result[id] = theme;
    }
  }
  return result;
}

/**
 * Встроенная тема либо своя, поверх встроенной.
 *
 * Неизвестное имя (удалённая из JSON тема, опечатка) не ломает
 * интерфейс: включается тёмная тема по умолчанию.
 */
function themeId(value: unknown, custom: Record<string, CustomTheme>): string {
  const id = text(value);
  if (id === null) return "dark";
  if (BUILTIN_IDS.has(id) || custom[id]) return id;
  return "dark";
}

/** Отбор оформления из всего файла настроек. */
function appearance(data: Record<string, unknown>): AppSettings {
  const custom = themes(data.themes);
  const accent = text(data.accent);
  return {
    theme: themeId(data.theme, custom),
    accent: accent !== null && COLOR.test(accent) ? accent : null,
    themes: custom,
    filePath: paths.configFile,
  };
}

/** Текущее оформление: для запуска окна и для диалога настроек. */
export async function readAppearance(): Promise<AppSettings> {
  return appearance(await readFile_());
}

/**
 * Меняет оформление и записывает файл.
 *
 * Патч объединяется с текущим содержимым: темы и акцент меняются
 * независимо, а ключ нейросети при этом остаётся нетронутым.
 */
export async function patchAppearance(patch: SettingsPatch): Promise<AppSettings> {
  const data = await readFile_();
  if (typeof patch.theme === "string" && patch.theme.trim() !== "") {
    data.theme = patch.theme.trim();
  }
  if ("accent" in patch) {
    if (patch.accent === null) {
      // Сброс акцента — это отсутствие значения, а не пустая строка.
      delete data.accent;
    } else if (typeof patch.accent === "string" && COLOR.test(patch.accent)) {
      data.accent = patch.accent;
    }
  }
  await writeFile_(data);
  return appearance(data);
}

/**
 * Папка с локальными установщиками, найденная при прошлом обновлении.
 *
 * Живёт в том же settings.json, а не в отдельном файле: файл на всё
 * один, и разводить его ради одного значения незачем. Ключ не
 * относится к оформлению, поэтому в интерфейс он не отдаётся — так
 * же, как и ключ API нейросети.
 */
export async function readUpdateDir(): Promise<string | null> {
  return text((await readFile_()).updateDir);
}

/** Запоминает папку, в которой нашёлся установщик. Ошибка не мешает. */
export async function rememberUpdateDir(dir: string): Promise<void> {
  try {
    const data = await readFile_();
    data.updateDir = dir;
    await writeFile_(data);
  } catch {
    // Настройки недоступны — установку это не блокирует: папка нужна
    // лишь чтобы не искать её заново в следующий раз.
  }
}

/**
 * Открывает файл настроек в системном редакторе.
 *
 * Путь лежит вне открытых проектов, поэтому renderer его знать не
 * может: он спрашивает главный процесс, а тот открывает свой файл.
 * Если настроек ещё ни разу не было — создаём пустой файл, иначе
 * редактор открыл бы несуществующий путь.
 */
export async function openSettingsFile(): Promise<boolean> {
  await readFile_();
  const error = await shell.openPath(paths.configFile);
  if (error) {
    throw new Error(error);
  }
  return true;
}