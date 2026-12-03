import { describe, expect, it } from 'vitest';
import { contrastRatio, isValidHex, normalizeHex, readableOn } from './colorMath';
import {
  applyAccentPreset,
  customThemeStorageKey,
  deriveAccentTokens,
  deriveThemeVars,
  emptyCustomTheme,
  exportThemeJson,
  loadCustomTheme,
  parseThemeJson,
  resetMode,
  saveCustomTheme,
  setThemeColor,
  themeVarsCacheKey,
} from './customTheme';
import { accentPresets, defaultColors } from './themeDefaults';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    data,
  };
}

describe('hex validation and normalisation', () => {
  it('normalises 3 and 6 digit hex to upper-case #RRGGBB', () => {
    expect(normalizeHex('#5a4fd8')).toBe('#5A4FD8');
    expect(normalizeHex('5a4fd8')).toBe('#5A4FD8');
    expect(normalizeHex(' #abc ')).toBe('#AABBCC');
  });

  it('rejects invalid input', () => {
    for (const bad of ['', '#12', '#GGGGGG', '#12345678', 'red', null, undefined, 42]) {
      expect(isValidHex(bad)).toBe(false);
    }
  });
});

describe('accent derived tokens', () => {
  it('derives the whole accent family from the brand colour', () => {
    const vars = deriveAccentTokens('light', '#2F6FED');
    expect(vars['--accent']).toBe('#2F6FED');
    expect(vars['--accent-hover']).toMatch(/^#[0-9A-F]{6}$/);
    expect(vars['--accent-strong']).toMatch(/^#[0-9A-F]{6}$/);
    expect(vars['--accent-soft']).toBe('rgba(47,111,237,0.1)');
    expect(vars['--accent-muted']).toBe('rgba(47,111,237,0.22)');
    expect(vars['--focus-ring']).toContain('rgba(47,111,237,0.45)');
  });

  it('darkens hover in light mode and lightens it in dark mode', () => {
    expect(deriveAccentTokens('light', '#5A4FD8')['--accent-hover']).not.toBe('#5A4FD8');
    const light = deriveAccentTokens('light', '#808080')['--accent-hover'] ?? '#FFFFFF';
    const dark = deriveAccentTokens('dark', '#808080')['--accent-hover'] ?? '#000000';
    expect(light < '#808080').toBe(true);
    expect(dark > '#808080').toBe(true);
  });

  it('picks readable on-accent ink for light and dark accents', () => {
    expect(deriveAccentTokens('light', '#5A4FD8')['--on-accent']).toBe('#FFFFFF');
    expect(deriveAccentTokens('dark', '#FDE68A')['--on-accent']).toBe('#16171A');
    expect(contrastRatio('#FDE68A', readableOn('#FDE68A'))).toBeGreaterThan(4.5);
  });

  it('every preset keeps readable on-accent ink', () => {
    for (const preset of accentPresets) {
      for (const accent of [preset.light, preset.dark]) {
        expect(contrastRatio(accent, readableOn(accent))).toBeGreaterThan(3);
      }
    }
  });

  it('defaults produce no variables so factory CSS stays untouched', () => {
    expect(deriveThemeVars('light', {})).toEqual({});
    expect(deriveThemeVars('dark', {})).toEqual({});
  });

  it('derives text, surface and border families from the chosen core colours', () => {
    const vars = deriveThemeVars('light', { canvas: '#F4EFE6', text: '#2B2118', border: '#D9CFC0' });
    expect(vars['--canvas']).toBe('#F4EFE6');
    expect(vars['--text-primary']).toBe('#2B2118');
    expect(vars['--text-secondary']).toMatch(/^#[0-9A-F]{6}$/);
    expect(vars['--surface-subtle']).toMatch(/^#[0-9A-F]{6}$/);
    expect(vars['--border-hairline']).toBe('#D9CFC0');
    expect(vars['--border-strong']).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe('independent light / dark storage', () => {
  it('customising light never changes dark, and vice versa', () => {
    let state = emptyCustomTheme();
    state = setThemeColor(state, 'light', 'accent', '#2F6FED');
    expect(state.light.accent).toBe('#2F6FED');
    expect(state.dark).toEqual({});
    state = setThemeColor(state, 'dark', 'canvas', '#000000');
    expect(state.dark.canvas).toBe('#000000');
    expect(state.light.canvas).toBeUndefined();
  });

  it('ignores invalid colours', () => {
    const state = emptyCustomTheme();
    expect(setThemeColor(state, 'light', 'accent', 'nope')).toBe(state);
  });

  it('persists and reloads both modes separately', () => {
    const storage = memoryStorage();
    let state = setThemeColor(emptyCustomTheme(), 'light', 'accent', '#2F6FED');
    state = setThemeColor(state, 'dark', 'accent', '#6EA2FF');
    saveCustomTheme(state, storage);
    const loaded = loadCustomTheme(storage);
    expect(loaded.light.accent).toBe('#2F6FED');
    expect(loaded.dark.accent).toBe('#6EA2FF');
    const cache = JSON.parse(storage.data.get(themeVarsCacheKey) ?? '{}');
    expect(cache.light['--accent']).toBe('#2F6FED');
    expect(cache.dark['--accent']).toBe('#6EA2FF');
  });

  it('drops corrupt or unknown stored values', () => {
    const storage = memoryStorage();
    storage.setItem(customThemeStorageKey, JSON.stringify({ light: { accent: 'zzz', canvas: '#fff', evil: '#000000' }, dark: 5 }));
    const loaded = loadCustomTheme(storage);
    expect(loaded.light).toEqual({ canvas: '#FFFFFF' });
    expect(loaded.dark).toEqual({});
    storage.setItem(customThemeStorageKey, '{not json');
    expect(loadCustomTheme(storage)).toEqual(emptyCustomTheme());
  });

  it('applying a preset sets the tuned accent for each mode', () => {
    const teal = accentPresets.find((preset) => preset.id === 'teal')!;
    const state = applyAccentPreset(emptyCustomTheme(), teal);
    expect(state.light.accent).toBe(teal.light);
    expect(state.dark.accent).toBe(teal.dark);
  });

  it('ships six presets with the factory indigo first', () => {
    expect(accentPresets).toHaveLength(6);
    expect(accentPresets[0]?.light).toBe(defaultColors.light.accent);
    expect(accentPresets[0]?.dark).toBe(defaultColors.dark.accent);
  });
});

describe('reset to default', () => {
  it('resets only the requested mode and clears storage when everything is default', () => {
    const storage = memoryStorage();
    let state = setThemeColor(emptyCustomTheme(), 'light', 'accent', '#2F6FED');
    state = setThemeColor(state, 'dark', 'accent', '#6EA2FF');
    state = resetMode(state, 'light');
    expect(state.light).toEqual({});
    expect(state.dark.accent).toBe('#6EA2FF');
    saveCustomTheme(state, storage);
    expect(storage.data.has(customThemeStorageKey)).toBe(true);
    saveCustomTheme(resetMode(state, 'dark'), storage);
    expect(storage.data.has(customThemeStorageKey)).toBe(false);
    expect(storage.data.has(themeVarsCacheKey)).toBe(false);
  });
});

describe('JSON export / import', () => {
  it('round-trips through export and import', () => {
    let state = setThemeColor(emptyCustomTheme(), 'light', 'accent', '#2F6FED');
    state = setThemeColor(state, 'dark', 'priorityHigh', '#FF0000');
    const result = parseThemeJson(exportThemeJson(state));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.state).toEqual(state);
  });

  it('normalises hex values on import', () => {
    const result = parseThemeJson('{"light":{"accent":"2f6fed"}}');
    expect(result.ok && result.state.light.accent).toBe('#2F6FED');
  });

  it('reports graceful errors', () => {
    expect(parseThemeJson('nope')).toEqual({ ok: false, error: 'Enter valid JSON and try again.' });
    expect(parseThemeJson('[]').ok).toBe(false);
    expect(parseThemeJson('{}').ok).toBe(false);
    const bad = parseThemeJson('{"light":{"accent":"javascript:alert(1)"}}');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain('Accent color');
  });

  it('ignores unknown keys', () => {
    const result = parseThemeJson('{"dark":{"accent":"#6EA2FF","foo":"#000000"}}');
    expect(result.ok && result.state.dark).toEqual({ accent: '#6EA2FF' });
  });
});
