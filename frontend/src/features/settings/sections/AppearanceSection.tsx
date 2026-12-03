import { useI18n } from '../../../i18n';
import { Activity, Check, Clock3, Globe, LoaderCircle, Monitor, MoonStar, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { languageLabelKeys } from '../languageLabels';
import { messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { Toggle } from '../components/Toggle';
import { caption, field, input, quietButton, useIconScale } from '../styles';
import { CustomSelect } from '../../../components/ui/CustomSelect';
import { setHapticsEnabled, useHapticsEnabled } from '../../../lib/haptics';
import { setCalendarWheelDirection, useCalendarWheelDirection, wheelDirectionOptions } from '../../calendar/wheelDirection';
import { updatePreferences, usePreferences } from '../../../runtime';
import { useAppearanceStore } from '../../../theme/appearanceStore';
import { useResolvedTheme } from '../../../theme/ThemeProvider';
import { AppearanceColorPanel } from './AppearanceColorPanel';

const colorModes = [
  { value: 'tag', labelKey: 'settings.appearance.colorByTag' },
  { value: 'project', labelKey: 'settings.appearance.colorByList' },
  { value: 'priority', labelKey: 'settings.appearance.colorByPriority' },
] as const;

export function AppearanceSection({ notify }: { notify: SettingsResult }) {
  const { locale, preference, setLanguage, t } = useI18n();
  const colorModeOptions = colorModes.map(({ value, labelKey }) => ({ value, label: t(labelKey) }));
  const iconScale = useIconScale();
  const hapticsEnabled = useHapticsEnabled();
  const wheelDirection = useCalendarWheelDirection();
  const preferences = usePreferences();
  const appearance = useAppearanceStore((state) => state);
  const resolved = useResolvedTheme();
  const [opacity, setOpacity] = useState(preferences.weekViewOpacity);
  const [colorMode, setColorMode] = useState(preferences.weekColorMode);
  const [pomodoro, setPomodoro] = useState(preferences.defaultPomodoroMin);
  const [shortBreak, setShortBreak] = useState(preferences.defaultShortBreakMin ?? 5);
  const [longBreak, setLongBreak] = useState(preferences.defaultLongBreakMin ?? 15);
  const [longBreakEvery, setLongBreakEvery] = useState(preferences.defaultLongBreakEvery ?? 4);
  const [busy, setBusy] = useState(false);
  const validDurations = pomodoro >= 5 && pomodoro <= 120 && shortBreak >= 1 && shortBreak <= 30 &&
    longBreak >= 1 && longBreak <= 60 && longBreakEvery >= 2 && longBreakEvery <= 8 &&
    [pomodoro, shortBreak, longBreak, longBreakEvery].every(Number.isInteger);

  useEffect(() => {
    setOpacity(preferences.weekViewOpacity);
    setColorMode(preferences.weekColorMode);
    setPomodoro(preferences.defaultPomodoroMin);
    setShortBreak(preferences.defaultShortBreakMin ?? 5);
    setLongBreak(preferences.defaultLongBreakMin ?? 15);
    setLongBreakEvery(preferences.defaultLongBreakEvery ?? 4);
  }, [preferences.weekViewOpacity, preferences.weekColorMode, preferences.defaultPomodoroMin,
    preferences.defaultShortBreakMin, preferences.defaultLongBreakMin, preferences.defaultLongBreakEvery]);

  async function persist(patch: Record<string, unknown>) {
    setBusy(true);
    try {
      await updatePreferences(patch);
      notify(t('settings.appearance.saved'));
    } catch (error) {
      notify(t('settings.appearance.saveFailed', { message: messageFor(error) }));
    } finally {
      setBusy(false);
    }
  }

  function applyTheme(theme: 'system' | 'light' | 'dark') {
    appearance.applyAppearancePreferences({ theme });
    void persist({ theme });
  }

  return (
    <>
      <SettingsCard id='appearance-language-heading' title={t('settings.language.title')} icon={Globe}>
        <div className='grid grid-cols-3 gap-1 rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] p-1'
          role='group' aria-labelledby='appearance-language-heading'>
          {(['system', 'zh-CN', 'en-US'] as const).map((option) => {
            const selected = preference === option;
            return <button key={option} type='button' aria-pressed={selected} onClick={() => setLanguage(option)}
              lang={option === 'en-US' ? 'en-US' : locale}
              className={`min-h-10 rounded-lg px-2 py-1 text-xs font-medium leading-tight transition-colors ${selected ? 'bg-[color:var(--surface)] text-[color:var(--accent)] shadow-[var(--card-shadow)]' : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'}`}>
              {t(languageLabelKeys[option])}
            </button>;
          })}
        </div>
      </SettingsCard>

      <SettingsCard id='appearance-theme-heading' title={t('settings.appearance.title')} icon={Sun}>
        <fieldset className='min-w-0'>
          <legend className={`${caption} mb-2`}>{t('settings.appearance.theme')}</legend>
          <div className='grid grid-cols-3 gap-1 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] p-1'>
            {([['system', t('settings.appearance.themeSystem'), Monitor], ['light', t('settings.appearance.themeLight'), Sun], ['dark', t('settings.appearance.themeDark'), MoonStar]] as const).map(([option, label, Icon]) => {
              const selected = appearance.theme === option;
              return <button type='button' className={`grid min-w-0 min-h-12 place-items-center content-center gap-1 rounded-lg px-0.5 py-1 text-11 font-medium leading-tight transition-colors ${selected ? 'bg-[color:var(--surface)] text-[color:var(--accent)] shadow-[var(--card-shadow)]' : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'}`} aria-pressed={selected} key={option}
                title={option === 'system' ? t('settings.appearance.currentTheme', { theme: t(resolved === 'dark' ? 'settings.appearance.themeDark' : 'settings.appearance.themeLight') }) : undefined}
                onClick={() => applyTheme(option)}><Icon size={15 * iconScale} aria-hidden /><span>{label}</span></button>;
            })}
          </div>
        </fieldset>
        <AppearanceColorPanel mode={resolved} notify={notify} />
        <Toggle label={t('settings.appearance.haptics')} checked={hapticsEnabled} onChange={setHapticsEnabled} />
      </SettingsCard>

      <SettingsCard id='appearance-week-heading' title={t('settings.appearance.week')} icon={Activity}>
        <div className={`flex justify-between gap-2 ${caption}`}><label htmlFor='week-opacity'>{t('settings.appearance.opacity')}</label><output className='tabular-nums text-[color:var(--accent)]' htmlFor='week-opacity'>{Math.round(opacity * 100)}%</output></div>
        <input id='week-opacity' className='morandi-slider w-full h-5 disabled:opacity-40' type='range' min='20' max='100' step='5'
          value={Math.round(opacity * 100)} disabled={busy}
          onChange={(event) => setOpacity(Number(event.target.value) / 100)}
          onPointerUp={(event) => void persist({ weekViewOpacity: Number(event.currentTarget.value) / 100 })}
          onKeyUp={(event) => {
            if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
              void persist({ weekViewOpacity: Number(event.currentTarget.value) / 100 });
            }
          }} />
        <div className={field}><span>{t('settings.appearance.blockColor')}</span>
          <CustomSelect ariaLabel={t('settings.appearance.blockColor')} value={colorMode} options={colorModeOptions} disabled={busy}
            onChange={(mode) => { setColorMode(mode); void persist({ weekColorMode: mode }); }} />
        </div>
        <div className={field}><span>{t('settings.appearance.wheel')}</span>
          <CustomSelect ariaLabel={t('settings.appearance.wheel')} value={wheelDirection} options={wheelDirectionOptions}
            onChange={setCalendarWheelDirection} />
        </div>
      </SettingsCard>

      <SettingsCard id='appearance-pomodoro-heading' title={t('settings.appearance.pomodoro')} icon={Clock3}>
        <div className='grid grid-cols-2 gap-2.5'>
          <label className={field}><span>{t('settings.appearance.focusMin')}</span><input className={`${input} tabular-nums`} type='number' min='5' max='120' step='5' value={pomodoro} onChange={(event) => setPomodoro(Number(event.target.value))} /></label>
          <label className={field}><span>{t('settings.appearance.shortMin')}</span><input className={`${input} tabular-nums`} type='number' min='1' max='30' value={shortBreak} onChange={(event) => setShortBreak(Number(event.target.value))} /></label>
          <label className={field}><span>{t('settings.appearance.longMin')}</span><input className={`${input} tabular-nums`} type='number' min='1' max='60' value={longBreak} onChange={(event) => setLongBreak(Number(event.target.value))} /></label>
          <label className={field}><span>{t('settings.appearance.longEvery')}</span><input className={`${input} tabular-nums`} type='number' min='2' max='8' value={longBreakEvery} onChange={(event) => setLongBreakEvery(Number(event.target.value))} /></label>
        </div>
        <button type='button' className={quietButton} disabled={busy || !validDurations}
          onClick={() => void persist({ defaultPomodoroMin: pomodoro, defaultShortBreakMin: shortBreak, defaultLongBreakMin: longBreak, defaultLongBreakEvery: longBreakEvery })}>
          {busy ? <LoaderCircle className='animate-spin' size={15 * iconScale} /> : <Check size={15 * iconScale} />}{t('settings.appearance.saveFocus')}
        </button>
      </SettingsCard>
    </>
  );
}
