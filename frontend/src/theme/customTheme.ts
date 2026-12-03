import { t } from '../i18n';
import { demoLocalKey } from '../demo/demoMode';
import { luminance, mix, normalizeHex, readableOn, rgba } from './colorMath';
import { defaultColors, themeKeys, themeLabels, type ThemeColors, type ThemeKey, type ThemeMode } from './themeDefaults';

export const customThemeStorageKey = demoLocalKey('dailyos-custom-theme');
/** Pre-computed CSS variables per mode, read by the inline boot script in index.html so the first paint is already themed. */
export const themeVarsCacheKey = demoLocalKey('dailyos-theme-vars');

export type ThemeOverrides = Partial<ThemeColors>;

export interface CustomThemeState {
  version: 1;
  light: ThemeOverrides;
  dark: ThemeOverrides;
}

export type ThemeVars = Record<string, string>;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function emptyCustomTheme(): CustomThemeState {
  return { version: 1, light: {}, dark: {} };
}

export function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Keeps only known keys with valid hex values, normalised to #RRGGBB. */
export function sanitizeOverrides(raw: unknown): ThemeOverrides {
  const result: ThemeOverrides = {};
  if (!raw || typeof raw !== 'object') return result;
  for (const key of themeKeys) {
    const hex = normalizeHex((raw as Record<string, unknown>)[key]);
    if (hex) result[key] = hex;
  }
  return result;
}

export function sameOverrides(a: ThemeOverrides, b: ThemeOverrides): boolean {
  return themeKeys.every((key) => a[key] === b[key]);
}

export function effectiveColors(mode: ThemeMode, overrides: ThemeOverrides): ThemeColors {
  return { ...defaultColors[mode], ...overrides };
}

/** Derived accent family: hover / strong / soft / muted / focus ring and readable on-accent ink. */
export function deriveAccentTokens(mode: ThemeMode, accent: string): ThemeVars {
  const dark = mode === 'dark';
  const strong = dark ? mix(accent, '#FFFFFF', 0.25) : mix(accent, '#000000', 0.22);
  return {
    '--accent': accent,
    '--accent-hover': dark ? mix(accent, '#FFFFFF', 0.14) : mix(accent, '#000000', 0.12),
    '--accent-strong': strong,
    '--accent-soft': rgba(accent, dark ? 0.16 : 0.1),
    '--accent-muted': rgba(accent, dark ? 0.32 : 0.22),
    '--focus-ring': `0 0 0 2px var(--canvas), 0 0 0 4px ${rgba(accent, dark ? 0.55 : 0.45)}`,
    '--on-accent': readableOn(accent),
  };
}

/** Builds the CSS variables for the keys the user actually customised; an untouched mode yields {} so factory CSS stays in charge. */
export function deriveThemeVars(mode: ThemeMode, overrides: ThemeOverrides): ThemeVars {
  const colors = effectiveColors(mode, overrides);
  const has = (...keys: ThemeKey[]) => keys.some((key) => overrides[key] !== undefined);
  const vars: ThemeVars = {};

  if (has('accent')) Object.assign(vars, deriveAccentTokens(mode, colors.accent));
  if (has('canvas')) vars['--canvas'] = colors.canvas;
  if (has('sidebar')) vars['--sidebar'] = colors.sidebar;
  if (has('surface')) vars['--surface'] = colors.surface;
  if (has('canvas', 'surface', 'text')) {
    const base = has('surface') ? colors.surface : colors.canvas;
    vars['--surface-subtle'] = mix(base, colors.text, luminance(colors.canvas) > 0.5 ? 0.04 : 0.06);
    vars['--surface-hover'] = mix(base, colors.text, luminance(colors.canvas) > 0.5 ? 0.07 : 0.1);
    vars['--surface-inset'] = luminance(colors.canvas) > 0.5 ? mix(colors.canvas, colors.text, 0.02) : colors.canvas;
  }
  if (has('text', 'canvas')) {
    vars['--text-primary'] = colors.text;
    vars['--text-secondary'] = mix(colors.text, colors.canvas, 0.36);
    vars['--text-muted'] = mix(colors.text, colors.canvas, 0.58);
  }
  if (has('border', 'text')) {
    vars['--border-hairline'] = colors.border;
    vars['--border-strong'] = mix(colors.border, colors.text, 0.16);
  }
  if (has('priorityHigh')) vars['--priority-high'] = colors.priorityHigh;
  if (has('priorityMedium')) vars['--priority-medium'] = colors.priorityMedium;
  if (has('priorityLow')) vars['--priority-low'] = colors.priorityLow;
  if (has('priorityNone')) vars['--priority-none'] = colors.priorityNone;
  return vars;
}

export const allThemeVarNames: readonly string[] = [
  '--accent', '--accent-hover', '--accent-strong', '--accent-soft', '--accent-muted', '--focus-ring', '--on-accent',
  '--canvas', '--sidebar', '--surface', '--surface-subtle', '--surface-hover', '--surface-inset',
  '--text-primary', '--text-secondary', '--text-muted', '--border-hairline', '--border-strong',
  '--priority-high', '--priority-medium', '--priority-low', '--priority-none',
];

/** Applies the derived variables inline on <html>, first clearing every variable this engine may have set before. */
export function applyThemeVars(root: HTMLElement, vars: ThemeVars): void {
  for (const name of allThemeVarNames) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
}

export function applyCustomTheme(root: HTMLElement, mode: ThemeMode, state: CustomThemeState): void {
  applyThemeVars(root, deriveThemeVars(mode, state[mode]));
}

export function loadCustomTheme(storage: StorageLike | null = browserStorage()): CustomThemeState {
  if (!storage) return emptyCustomTheme();
  try {
    const raw = storage.getItem(customThemeStorageKey);
    if (!raw) return emptyCustomTheme();
    const parsed = JSON.parse(raw) as Partial<CustomThemeState>;
    return { version: 1, light: sanitizeOverrides(parsed.light), dark: sanitizeOverrides(parsed.dark) };
  } catch {
    return emptyCustomTheme();
  }
}

export function saveCustomTheme(state: CustomThemeState, storage: StorageLike | null = browserStorage()): void {
  if (!storage) return;
  try {
    const empty = Object.keys(state.light).length === 0 && Object.keys(state.dark).length === 0;
    if (empty) {
      storage.removeItem(customThemeStorageKey);
      storage.removeItem(themeVarsCacheKey);
      return;
    }
    storage.setItem(customThemeStorageKey, JSON.stringify(state));
    storage.setItem(themeVarsCacheKey, JSON.stringify({
      light: deriveThemeVars('light', state.light),
      dark: deriveThemeVars('dark', state.dark),
    }));
  } catch {
    /* storage full or blocked: the theme still applies for this session */
  }
}

/** Pure updates: each returns a new state and only ever touches the requested mode. */
export function setThemeColor(state: CustomThemeState, mode: ThemeMode, key: ThemeKey, value: string): CustomThemeState {
  const hex = normalizeHex(value);
  if (!hex) return state;
  return { ...state, [mode]: { ...state[mode], [key]: hex } };
}

export function applyAccentPreset(state: CustomThemeState, preset: { light: string; dark: string }): CustomThemeState {
  return { ...state, light: { ...state.light, accent: preset.light }, dark: { ...state.dark, accent: preset.dark } };
}

export function resetMode(state: CustomThemeState, mode: ThemeMode): CustomThemeState {
  return { ...state, [mode]: {} };
}

export function exportThemeJson(state: CustomThemeState): string {
  return JSON.stringify({ app: 'dailyos-theme', version: 1, light: state.light, dark: state.dark }, null, 2);
}

export type ParseThemeResult = { ok: true; state: CustomThemeState } | { ok: false; error: string };

export function parseThemeJson(text: string): ParseThemeResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: t('settings.themeImport.invalidJson') };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: t('settings.themeImport.objectRequired') };
  const record = data as Record<string, unknown>;
  const state = emptyCustomTheme();
  for (const mode of ['light', 'dark'] as const) {
    const section = record[mode];
    if (section === undefined) continue;
    if (!section || typeof section !== 'object' || Array.isArray(section)) return { ok: false, error: t('settings.themeImport.invalidPalette', { mode }) };
    for (const [key, value] of Object.entries(section as Record<string, unknown>)) {
      if (!(themeKeys as readonly string[]).includes(key)) continue;
      const hex = normalizeHex(value);
      if (!hex) return { ok: false, error: t('settings.themeImport.invalidColor', {
        mode: t(mode === 'light' ? 'settings.appearance.themeLight' : 'settings.appearance.themeDark'),
        color: themeLabels[key as ThemeKey],
      }) };
      state[mode][key as ThemeKey] = hex;
    }
  }
  if (Object.keys(state.light).length === 0 && Object.keys(state.dark).length === 0) {
    return { ok: false, error: t('settings.themeImport.empty') };
  }
  return { ok: true, state };
}
