import { useI18n } from '../../i18n';
import { useBackdropDismiss } from '../../lib/useBackdropDismiss';
import { useState } from 'react';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import { formatSchedule, formatWeeklyFrequency, weekdayLabel, weekdayLabels, type HabitSchedule } from './habitSchedule';

const stepBtn = 'w-8 h-8 rounded-full border border-[color:var(--border-hairline)] flex items-center justify-center text-[color:var(--text-secondary)] disabled:opacity-30 active:scale-[0.95]';
const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];

type Mode = 'day' | 'week' | 'interval';
const MODES = [{ id: 'day', label: 'views.habits.byDay' }, { id: 'week', label: 'views.habits.byWeek' }, { id: 'interval', label: 'views.habits.byInterval' }] as const;

export function Stepper({ value, min, max, label, onChange }: { value: number; min: number; max: number; label: string; onChange: (value: number) => void }) {
  const { t } = useI18n();
  return (
    <div className='inline-flex items-center gap-3'>
      <button type='button' aria-label={t('views.habits.decrease', { label })} disabled={value <= min} onClick={() => onChange(value - 1)} className={stepBtn}><Minus className='w-3.5 h-3.5' /></button>
      <span className='w-6 text-center text-sm font-semibold tabular-nums text-[color:var(--text-primary)]'>{value}</span>
      <button type='button' aria-label={t('views.habits.increase', { label })} disabled={value >= max} onClick={() => onChange(value + 1)} className={stepBtn}><Plus className='w-3.5 h-3.5' /></button>
    </div>
  );
}

const modeOf = (s: HabitSchedule): Mode => (s.type === 'weekly_count' ? 'week' : s.type === 'interval' ? 'interval' : 'day');

function selectedDays(s: HabitSchedule): number[] {
  if (s.type === 'weekdays') return [1, 2, 3, 4, 5];
  if (s.type === 'weekends') return [6, 7];
  return s.type === 'custom_days' ? s.days : ALL_DAYS;
}

function withDays(s: HabitSchedule, days: number[]): HabitSchedule {
  const key = days.join(',');
  const type = key === ALL_DAYS.join(',') ? 'daily' : key === '1,2,3,4,5' ? 'weekdays' : key === '6,7' ? 'weekends' : 'custom_days';
  return { ...s, type, days: type === 'custom_days' ? days : [] };
}

export function HabitFrequencyPicker({ schedule, onChange }: { schedule: HabitSchedule; onChange: (next: HabitSchedule) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const backdrop = useBackdropDismiss(open, () => setOpen(false));
  const mode = modeOf(schedule);
  const days = selectedDays(schedule);

  const switchMode = (next: Mode) => {
    if (next === 'week') onChange({ ...schedule, type: 'weekly_count' });
    else if (next === 'interval') onChange({ ...schedule, type: 'interval' });
    else onChange(withDays(schedule, days));
  };
  const toggleDay = (day: number) => onChange(withDays(schedule, days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b)));

  return (
    <div className='relative'>
      <button type='button' aria-haspopup='dialog' aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className='inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-sm text-[color:var(--text-primary)] bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] hover:border-[color:var(--accent)] transition-colors'>
        {formatSchedule(schedule)}<ChevronDown className='w-3.5 h-3.5 text-[color:var(--text-muted)]' />
      </button>
      {open && (
        <>
          <div className='fixed inset-0 z-10' aria-hidden='true' {...backdrop} />
          <div role='dialog' aria-label={t('views.habits.repeatFrequency')} className='absolute right-0 top-full z-20 mt-2 w-[296px] max-w-[calc(100vw-2.5rem)] space-y-3 rounded-2xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-3.5 shadow-xl'>
            <div className='grid grid-cols-3 gap-1 rounded-xl bg-[#F5F6F8] dark:bg-[#0F1012] p-1'>
              {MODES.map((item) => (
                <button key={item.id} type='button' aria-pressed={mode === item.id} onClick={() => switchMode(item.id)}
                  className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${mode === item.id ? 'bg-[color:var(--surface)] text-[color:var(--accent)] shadow-xs' : 'text-[color:var(--text-secondary)]'}`}>{t(item.label)}</button>
              ))}
            </div>
            {mode === 'day' && (
              <div className='flex items-center justify-between'>
                {weekdayLabels().map((label, index) => {
                  const day = index + 1;
                  const on = days.includes(day);
                  return <button key={label} type='button' aria-pressed={on} aria-label={weekdayLabel(day, 'long')} onClick={() => toggleDay(day)}
                    className={`w-8 h-8 rounded-full text-xs font-medium transition-colors ${on ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)]' : 'border border-[#DCD8CE] dark:border-[#33353B] text-[color:var(--text-secondary)]'}`}>{label}</button>;
                })}
              </div>
            )}
            {mode === 'week' && (
              <div className='flex items-center justify-between'>
                <span className='text-sm text-[color:var(--text-primary)]'>{formatWeeklyFrequency(schedule.weeklyDays)}</span>
                <Stepper value={schedule.weeklyDays} min={1} max={6} label={t('views.habits.daysPerWeek')} onChange={(weeklyDays) => onChange({ ...schedule, weeklyDays })} />
              </div>
            )}
            {mode === 'interval' && (
              <div className='flex items-center justify-between'>
                <span className='text-sm text-[color:var(--text-primary)]'>{t('views.habits.eachInterval', { count: schedule.intervalDays })}</span>
                <Stepper value={schedule.intervalDays} min={2} max={30} label={t('views.habits.intervalDays')} onChange={(intervalDays) => onChange({ ...schedule, intervalDays })} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
