import { Activity, Check, Clock3, LoaderCircle, Monitor, MoonStar, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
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

const colorModeOptions = [
  { value: 'tag', label: '标签优先' },
  { value: 'project', label: '清单优先' },
  { value: 'priority', label: '优先级优先' },
] as const;

export function AppearanceSection({ notify }: { notify: SettingsResult }) {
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
      notify('偏好设置已同步。');
    } catch (error) {
      notify(`保存偏好失败：${messageFor(error)}`);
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
      <SettingsCard id='appearance-theme-heading' title='外观' icon={Sun}>
        <fieldset className='min-w-0'>
          <legend className={`${caption} mb-2`}>主题</legend>
          <div className='grid grid-cols-3 gap-1 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] p-1'>
            {([['system', '跟随系统', Monitor], ['light', '浅色', Sun], ['dark', '深色', MoonStar]] as const).map(([option, label, Icon]) => {
              const selected = appearance.theme === option;
              return <button type='button' className={`grid min-w-0 min-h-12 place-items-center content-center gap-1 rounded-lg px-0.5 py-1 text-11 font-medium leading-tight transition-colors ${selected ? 'bg-[color:var(--surface)] text-[color:var(--accent)] shadow-[var(--card-shadow)]' : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'}`} aria-pressed={selected} key={option}
                title={option === 'system' ? `当前${resolved === 'dark' ? '深色' : '浅色'}` : undefined}
                onClick={() => applyTheme(option)}><Icon size={15 * iconScale} aria-hidden /><span>{label}</span></button>;
            })}
          </div>
        </fieldset>
        <AppearanceColorPanel mode={resolved} notify={notify} />
        <Toggle label='触觉反馈' checked={hapticsEnabled} onChange={setHapticsEnabled} />
      </SettingsCard>

      <SettingsCard id='appearance-week-heading' title='周视图' icon={Activity}>
        <div className={`flex justify-between gap-2 ${caption}`}><label htmlFor='week-opacity'>默认时间块透明度</label><output className='tabular-nums text-[color:var(--accent)]' htmlFor='week-opacity'>{Math.round(opacity * 100)}%</output></div>
        <input id='week-opacity' className='morandi-slider w-full h-5 disabled:opacity-40' type='range' min='20' max='100' step='5'
          value={Math.round(opacity * 100)} disabled={busy}
          onChange={(event) => setOpacity(Number(event.target.value) / 100)}
          onPointerUp={(event) => void persist({ weekViewOpacity: Number(event.currentTarget.value) / 100 })}
          onKeyUp={(event) => {
            if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
              void persist({ weekViewOpacity: Number(event.currentTarget.value) / 100 });
            }
          }} />
        <div className={field}><span>时间块颜色依据</span>
          <CustomSelect ariaLabel='时间块颜色依据' value={colorMode} options={colorModeOptions} disabled={busy}
            onChange={(mode) => { setColorMode(mode); void persist({ weekColorMode: mode }); }} />
        </div>
        <div className={field}><span>日历横向滚轮方向</span>
          <CustomSelect ariaLabel='日历横向滚轮方向' value={wheelDirection} options={wheelDirectionOptions}
            onChange={setCalendarWheelDirection} />
        </div>
      </SettingsCard>

      <SettingsCard id='appearance-pomodoro-heading' title='默认番茄钟' icon={Clock3}>
        <div className='grid grid-cols-2 gap-2.5'>
          <label className={field}><span>专注时长（分钟）</span><input className={`${input} tabular-nums`} type='number' min='5' max='120' step='5' value={pomodoro} onChange={(event) => setPomodoro(Number(event.target.value))} /></label>
          <label className={field}><span>短休息（分钟）</span><input className={`${input} tabular-nums`} type='number' min='1' max='30' value={shortBreak} onChange={(event) => setShortBreak(Number(event.target.value))} /></label>
          <label className={field}><span>长休息（分钟）</span><input className={`${input} tabular-nums`} type='number' min='1' max='60' value={longBreak} onChange={(event) => setLongBreak(Number(event.target.value))} /></label>
          <label className={field}><span>每几轮长休息</span><input className={`${input} tabular-nums`} type='number' min='2' max='8' value={longBreakEvery} onChange={(event) => setLongBreakEvery(Number(event.target.value))} /></label>
        </div>
        <button type='button' className={quietButton} disabled={busy || !validDurations}
          onClick={() => void persist({ defaultPomodoroMin: pomodoro, defaultShortBreakMin: shortBreak, defaultLongBreakMin: longBreak, defaultLongBreakEvery: longBreakEvery })}>
          {busy ? <LoaderCircle className='animate-spin' size={15 * iconScale} /> : <Check size={15 * iconScale} />}保存专注时长
        </button>
      </SettingsCard>
    </>
  );
}
