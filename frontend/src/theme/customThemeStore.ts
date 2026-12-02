import { create } from 'zustand';
import {
  applyAccentPreset,
  browserStorage,
  customThemeStorageKey,
  emptyCustomTheme,
  loadCustomTheme,
  parseThemeJson,
  resetMode,
  sameOverrides,
  sanitizeOverrides,
  saveCustomTheme,
  setThemeColor,
  type CustomThemeState,
  type ParseThemeResult,
} from './customTheme';
import type { ThemeKey, ThemeMode } from './themeDefaults';

interface ThemeRevision {
  theme: CustomThemeState;
  updatedAt: number | null;
}

interface CustomThemeStore extends ThemeRevision {
  scope: string | null;
  editCount: number;
  setColor: (mode: ThemeMode, key: ThemeKey, value: string) => void;
  applyPreset: (preset: { light: string; dark: string }) => void;
  resetMode: (mode: ThemeMode) => void;
  importJson: (text: string) => ParseThemeResult;
  selectScope: (scope: string) => void;
  acceptCloudTheme: (scope: string, revision: ThemeRevision) => void;
  reload: (key: string | null) => void;
}

const activeScopeKey = `${customThemeStorageKey}:active-scope`;
const revisionKey = (scope: string) => `${customThemeStorageKey}:account:${scope}`;

function readActiveScope(): string | null {
  try { return browserStorage()?.getItem(activeScopeKey) ?? null; } catch { return null; }
}

function readRevision(scope: string): ThemeRevision | undefined {
  try {
    const saved = browserStorage()?.getItem(revisionKey(scope));
    if (!saved) return undefined;
    const { theme, updatedAt } = JSON.parse(saved) as ThemeRevision;
    return {
      theme: { version: 1, light: sanitizeOverrides(theme.light), dark: sanitizeOverrides(theme.dark) },
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : null,
    };
  } catch {
    return undefined;
  }
}

function loadActiveTheme(): ThemeRevision & { scope: string | null } {
  const scope = readActiveScope();
  const revision = scope ? readRevision(scope) : undefined;
  return { scope, ...(revision ?? { theme: loadCustomTheme(), updatedAt: null }) };
}

function saveRevision(scope: string | null, revision: ThemeRevision): ThemeRevision {
  try {
    const storage = browserStorage();
    if (scope && storage) {
      storage.setItem(revisionKey(scope), JSON.stringify(revision));
      storage.setItem(activeScopeKey, scope);
    }
  } catch { /* The in-memory revision can still sync. */ }
  saveCustomTheme(revision.theme);
  return revision;
}

function sameTheme(a: CustomThemeState, b: CustomThemeState): boolean {
  return sameOverrides(a.light, b.light) && sameOverrides(a.dark, b.dark);
}

/** Synchronous initial read: the store already holds the saved palette on first render, before any effect runs. */
export const useCustomThemeStore = create<CustomThemeStore>()((set, get) => {
  function edit(update: (theme: CustomThemeState) => CustomThemeState) {
    const current = get();
    const theme = update(current.theme);
    if (sameTheme(theme, current.theme)) return;
    const updatedAt = Math.max(Date.now(), (current.updatedAt ?? 0) + 1);
    set({ ...saveRevision(current.scope, { theme, updatedAt }), editCount: current.editCount + 1 });
  }

  return {
    ...loadActiveTheme(),
    editCount: 0,
    setColor: (mode, key, value) => edit((theme) => setThemeColor(theme, mode, key, value)),
    applyPreset: (preset) => edit((theme) => applyAccentPreset(theme, preset)),
    resetMode: (mode) => edit((theme) => resetMode(theme, mode)),
    importJson: (text) => {
      const result = parseThemeJson(text);
      if (result.ok) {
        // Import replaces only the modes present in the JSON; the other mode is kept untouched.
        edit((current) => ({
          version: 1,
          light: Object.keys(result.state.light).length ? result.state.light : current.light,
          dark: Object.keys(result.state.dark).length ? result.state.dark : current.dark,
        }));
      }
      return result;
    },
    selectScope: (scope) => {
      const current = get();
      if (current.scope === scope) return;
      const revision = readRevision(scope) ?? {
        // The pre-sync cache belongs to the first account opened after upgrading.
        theme: current.scope === null ? current.theme : emptyCustomTheme(),
        updatedAt: current.scope === null ? current.updatedAt : null,
      };
      set({ scope, ...saveRevision(scope, revision) });
    },
    acceptCloudTheme: (scope, revision) => {
      const current = get();
      if (current.scope !== scope || revision.updatedAt === null ||
          (current.updatedAt !== null && revision.updatedAt < current.updatedAt)) return;
      if (revision.updatedAt === current.updatedAt && sameTheme(revision.theme, current.theme)) return;
      set(saveRevision(scope, revision));
    },
    reload: (key) => {
      const scope = readActiveScope();
      if (key !== null && key !== activeScopeKey && key !== (scope ? revisionKey(scope) : customThemeStorageKey)) return;
      const next = loadActiveTheme();
      const current = get();
      if (next.scope === current.scope && current.updatedAt !== null &&
          (next.updatedAt === null || next.updatedAt < current.updatedAt)) return;
      if (next.scope !== current.scope || next.updatedAt !== current.updatedAt || !sameTheme(next.theme, current.theme)) set(next);
    },
  };
});

export { customThemeStorageKey, emptyCustomTheme };
