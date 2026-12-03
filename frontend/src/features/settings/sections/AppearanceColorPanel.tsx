import { useI18n } from '../../../i18n';
import { Check, ChevronDown, ClipboardPaste, Copy, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { exportThemeJson, effectiveColors } from '../../../theme/customTheme';
import { useCustomThemeStore } from '../../../theme/customThemeStore';
import { normalizeHex } from '../../../theme/colorMath';
import {
  accentPresets,
  coreKeys,
  defaultColors,
  priorityKeys,
  themeLabels,
  type ThemeKey,
  type ThemeMode,
} from '../../../theme/themeDefaults';
import { caption, quietButton } from '../styles';

function ColorControl({ mode, themeKey }: { mode: ThemeMode; themeKey: ThemeKey }) {
  const overrides = useCustomThemeStore((state) => state.theme[mode]);
  const setColor = useCustomThemeStore((state) => state.setColor);
  const value = effectiveColors(mode, overrides)[themeKey];
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const invalid = draft !== null && normalizeHex(draft) === null;

  function commit(next: string) {
    setDraft(next);
    const hex = normalizeHex(next);
    if (hex) setColor(mode, themeKey, hex);
  }

  return (
    <div className='flex min-w-0 items-center gap-2.5 rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] px-2.5 py-2'>
      <input type='color' aria-label={themeLabels[themeKey]} value={value.toLowerCase()}
        className='size-8 shrink-0 cursor-pointer rounded-lg border border-[color:var(--border-hairline)] bg-transparent p-0.5'
        onChange={(event) => { setDraft(null); setColor(mode, themeKey, event.target.value); }} />
      <div className='grid min-w-0 flex-1 gap-0.5'>
        <span className='truncate text-11 text-[color:var(--text-secondary)]'>{themeLabels[themeKey]}</span>
        <input type='text' spellCheck={false} maxLength={7} aria-label={`${themeLabels[themeKey]} HEX`} aria-invalid={invalid}
          value={shown.toUpperCase()}
          className={`w-full min-w-0 bg-transparent font-mono-num text-12 text-[color:var(--text-primary)] outline-none ${invalid ? 'text-[color:var(--priority-high)]' : ''}`}
          onChange={(event) => commit(event.target.value)} onBlur={() => setDraft(null)} />
      </div>
    </div>
  );
}

export function AppearanceColorPanel({ mode, notify }: { mode: ThemeMode; notify: (message: string) => void }) {
  const { t } = useI18n();
  const theme = useCustomThemeStore((state) => state.theme);
  const applyPreset = useCustomThemeStore((state) => state.applyPreset);
  const resetMode = useCustomThemeStore((state) => state.resetMode);
  const importJson = useCustomThemeStore((state) => state.importJson);
  const [advanced, setAdvanced] = useState(false);
  const [importing, setImporting] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const accent = effectiveColors(mode, theme[mode]).accent.toUpperCase();
  const modeLabel = mode === 'dark' ? t('settings.colors.darkPalette') : t('settings.colors.lightPalette');
  const customised = Object.keys(theme[mode]).length > 0;

  async function copyJson() {
    try {
      await navigator.clipboard.writeText(exportThemeJson(theme));
      notify(t('settings.colors.copied'));
    } catch {
      setImporting(true);
      setText(exportThemeJson(theme));
      notify(t('settings.colors.copyFailed'));
    }
  }

  function runImport() {
    const result = importJson(text);
    if (!result.ok) { setError(result.error); return; }
    setError('');
    setText('');
    setImporting(false);
    notify(t('settings.colors.imported'));
  }

  return (
    <div className='grid gap-3.5 border-t border-[color:var(--border-hairline)] pt-3.5'>
      <fieldset className='min-w-0'>
        <legend className={`${caption} mb-2`}>{t('settings.colors.presets')}</legend>
        <div className='grid grid-cols-3 gap-1.5 sm:grid-cols-6'>
          {accentPresets.map((preset) => {
            const swatch = mode === 'dark' ? preset.dark : preset.light;
            const active = accent === swatch.toUpperCase();
            return (
              <button type='button' key={preset.id} aria-pressed={active} title={preset.label} onClick={() => applyPreset(preset)}
                className={`grid min-w-0 place-items-center gap-1.5 rounded-xl border px-1 py-2 text-11 transition-colors ${active ? 'border-[color:var(--accent)] text-[color:var(--text-primary)]' : 'border-[color:var(--border-hairline)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'}`}>
                <span className='relative grid size-6 place-items-center rounded-full' style={{ backgroundColor: swatch }}>
                  {active && <Check size={13} strokeWidth={3} aria-hidden style={{ color: '#FFFFFF' }} />}
                </span>
                <span className='w-full truncate text-center'>{preset.label}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className='grid gap-2'>
        <div className={`flex items-center justify-between gap-2 ${caption}`}>
          <span>{t('settings.colors.core')}</span>
          <span className='rounded-md bg-[color:var(--accent-soft)] px-1.5 py-0.5 text-11 font-medium text-[color:var(--accent)]'>{t('settings.colors.editing', { mode: modeLabel })}</span>
        </div>
        <div className='grid gap-2 sm:grid-cols-2'>
          {coreKeys.map((key) => <ColorControl key={`${mode}-${key}`} mode={mode} themeKey={key} />)}
        </div>
      </div>

      <div className='grid gap-2'>
        <button type='button' aria-expanded={advanced} onClick={() => setAdvanced((open) => !open)}
          className={`flex items-center justify-between rounded-xl px-1 py-1 text-left ${caption}`}>
          <span>{t('settings.colors.advanced')}</span>
          <ChevronDown size={15} aria-hidden className={`transition-transform ${advanced ? 'rotate-180' : ''}`} />
        </button>
        {advanced && (
          <div className='grid gap-2 sm:grid-cols-2'>
            {priorityKeys.map((key) => <ColorControl key={`${mode}-${key}`} mode={mode} themeKey={key} />)}
          </div>
        )}
      </div>

      <div className='flex flex-wrap gap-2'>
        <button type='button' className={quietButton} disabled={!customised} onClick={() => { resetMode(mode); notify(t('settings.colors.restored', { mode: modeLabel })); }}>
          <RotateCcw size={15} aria-hidden />{t('settings.colors.reset')}
        </button>
        <button type='button' className={quietButton} onClick={() => void copyJson()}>
          <Copy size={15} aria-hidden />{t('settings.colors.copy')}
        </button>
        <button type='button' className={quietButton} aria-expanded={importing} onClick={() => { setImporting((open) => !open); setError(''); }}>
          <ClipboardPaste size={15} aria-hidden />{t('settings.colors.paste')}
        </button>
      </div>

      {importing && (
        <div className='grid gap-2'>
          <textarea aria-label={t('settings.colors.json')} rows={6} spellCheck={false} value={text} onChange={(event) => setText(event.target.value)}
            placeholder={'{"light":{"accent":"#2F6FED"},"dark":{"accent":"#6EA2FF"}}'}
            className='w-full resize-y rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] px-3 py-2 font-mono-num text-12 text-[color:var(--text-primary)] outline-none focus:border-[color:var(--accent)]' />
          {error && <p role='alert' className='text-12 text-[color:var(--priority-high)]'>{error}</p>}
          <button type='button' className={quietButton} disabled={!text.trim()} onClick={runImport}>{t('settings.colors.import')}</button>
        </div>
      )}
      <p className='text-11 text-[color:var(--text-muted)]'>{t('settings.colors.paletteDefaults', { color: defaultColors[mode].accent })}</p>
    </div>
  );
}
