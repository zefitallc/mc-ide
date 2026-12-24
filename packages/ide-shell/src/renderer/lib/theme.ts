/**
 * Применение оформления к окну.
 *
 * Тема — это набор CSS-переменных на :root. Встроенные темы заданы
 * в index.css через [data-theme], а всё, что пользователь описал в
 * settings.json, ставится прямо в стиль элемента: так своя тема может
 * переопределить любое подмножество токенов, не требуя правок в CSS.
 *
 * Monaco о теме :root ничего не знает, поэтому редактор переключается
 * отдельно по признаку «светлая или тёмная» (см. JavaEditor).
 */
import { BUILTIN_THEMES, type AppSettings, type CustomTheme } from "../../shared/api.js";

export type ResolvedTheme = {
  id: string;
  label: string;
  base: "dark" | "light";
  tokens: Record<string, string>;
};

/** Тема для диалога настроек: встроенные и пользовательские вместе. */
export type ThemeCard = {
  id: string;
  label: string;
  base: "dark" | "light";
  custom: boolean;
  swatch: { bg: string; raised: string; accent: string };
};

/** Тема по умолчанию: та же, что и у сборки без настроек. */
const FALLBACK: ResolvedTheme = { id: "dark", label: "Тёмная", base: "dark", tokens: {} };

export function resolveTheme(settings: AppSettings): ResolvedTheme {
  const builtin = BUILTIN_THEMES.find((theme) => theme.id === settings.theme);
  if (builtin) {
    return { id: builtin.id, label: builtin.label, base: builtin.base, tokens: {} };
  }
  const custom: CustomTheme | undefined = settings.themes[settings.theme];
  if (custom) {
    return {
      id: settings.theme,
      label: custom.label ?? settings.theme,
      base: custom.base ?? "dark",
      tokens: custom.tokens ?? {},
    };
  }
  return FALLBACK;
}

/** Светлая ли тема: от этого зависит тема редактора. */
export function isLightTheme(settings: AppSettings): boolean {
  return resolveTheme(settings).base === "light";
}

/** Какие темы показывать в диалоге: встроенные и пользовательские вместе. */
export function themeList(settings: AppSettings): ThemeCard[] {
  const builtin: ThemeCard[] = BUILTIN_THEMES.map((theme) => ({
    id: theme.id,
    label: theme.label,
    base: theme.base,
    custom: false,
    swatch: { ...theme.swatch },
  }));
  const custom: ThemeCard[] = Object.entries(settings.themes).map(([id, theme]) => {
    // Образец своей темы рисуется поверх базовой встроенной: незаданные
    // токены в карточке подставлять нечем, а пустая плашка ничего бы
    // не сказала о том, как тема будет выглядеть.
    const base =
      BUILTIN_THEMES.find((item) => item.id === (theme.base ?? "dark")) ?? BUILTIN_THEMES[0]!;
    const tokens = theme.tokens ?? {};
    return {
      id,
      label: theme.label ?? id,
      base: theme.base ?? "dark",
      custom: true,
      swatch: {
        bg: tokens["--bg"] ?? base.swatch.bg,
        raised: tokens["--bg-raised"] ?? base.swatch.raised,
        // Акцент показываем тот, что получится у пользователя: он
        // переопределяет акцент темы, и образец должен это отражать.
        accent: settings.accent ?? tokens["--accent"] ?? base.swatch.accent,
      },
    };
  });
  return [...builtin, ...custom];
}

/** RGB цвета вида #rgb / #rrggbb / #rrggbbaa. null — цвет не распознан. */
function parseColor(color: string): [number, number, number] | null {
  const hex = color.trim().replace(/^#/, "");
  if (!/^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(hex)) {
    return null;
  }
  const short = hex.length === 3 || hex.length === 4;
  const part = (index: number): number => {
    const slice = short
      ? hex.slice(index, index + 1)
      : hex.slice(index * 2, index * 2 + 2);
    const value = Number.parseInt(slice, 16);
    return short ? value * 16 + value : value;
  };
  return [part(0), part(1), part(2)];
}

function toHex(rgb: [number, number, number]): string {
  return `#${rgb.map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Осветление цвета.
 *
 * Состояние наведения задаётся здесь, а не берётся из темы: акцент
 * пользователь задаёт один, а наведение обязано выглядеть как
 * наведение, даже если токен --accent-hover в теме не описан.
 */
function lighten(color: string, amount: number): string {
  const rgb = parseColor(color);
  if (!rgb) return color;
  return toHex([
    rgb[0] + (255 - rgb[0]) * amount,
    rgb[1] + (255 - rgb[1]) * amount,
    rgb[2] + (255 - rgb[2]) * amount,
  ]);
}

/**
 * Цвет текста на заливке: белый или почти чёрный.
 *
 * Считается воспринимаемая яркость, а не среднее арифметическое: на
 * среднем синем белый текст читается, на среднем жёлтом — нет, хотя
 * средние значения у них одинаковые.
 */
function contrastText(color: string): string {
  const rgb = parseColor(color);
  if (!rgb) return "#ffffff";
  const luminance = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  return luminance > 0.6 ? "#1b1b1b" : "#ffffff";
}

/** Переменные, которые задаёт пользовательский акцент. */
function accentTokens(accent: string): Record<string, string> {
  const text = contrastText(accent);
  return {
    "--accent": accent,
    "--accent-hover": lighten(accent, 0.18),
    "--accent-text": text,
    "--on-accent": text,
  };
}

/** Имена переменных, выставленные прошлым вызовом applyAppearance. */
let applied = new Set<string>();

/**
 * Применяет оформление к документу.
 *
 * Вызывается при каждом изменении настроек: токены прошлой темы
 * снимаются, иначе они остались бы висеть поверх новых.
 */
export function applyAppearance(settings: AppSettings): void {
  const root = document.documentElement;
  const theme = resolveTheme(settings);
  root.dataset.theme = theme.base === "light" ? "light" : "dark";

  for (const name of applied) {
    root.style.removeProperty(name);
  }
  applied = new Set<string>();

  const tokens: Record<string, string> = { ...theme.tokens };
  if (settings.accent) {
    Object.assign(tokens, accentTokens(settings.accent));
  }
  for (const [name, value] of Object.entries(tokens)) {
    root.style.setProperty(name, value);
    applied.add(name);
  }
}