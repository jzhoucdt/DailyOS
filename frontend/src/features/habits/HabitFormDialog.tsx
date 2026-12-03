import { useI18n } from '../../i18n';
import { useRef, useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { ColorPicker } from '../../components/ColorPicker';
import { HalfSheet } from '../../components/HalfSheet';
import { useCloseTopOverlay } from '../../lib/useCloseTopOverlay';
import { useKeyboardAwareFocus, useVisualViewportInset } from '../../lib/useVisualViewportInset';
import type { Habit } from '../../types';
import { HabitFrequencyPicker, Stepper } from './HabitFrequencyPicker';
import { DEFAULT_HABIT_CATEGORY, DURATION_DAYS, SECTIONS, defaultSchedule, formatHabitDays, habitSectionLabel, toDateKey, type HabitSchedule } from './habitSchedule';

export const HABIT_COLORS = ['#2DBE60', '#5A4FD8', '#F59E0B', '#E54D42', '#06B6D4', '#8B5CF6'] as const;

export interface HabitFormInput {
  id?: string;
  name: string;
  category: string;
  color: string;
  schedule: HabitSchedule;
  targetCount: number;
  reminderTime: string | null;
}

interface DialogProps {
  open: boolean;
  habit?: Habit;
  onSubmit: (input: HabitFormInput) => void | Promise<void>;
  onDismiss: () => void;
}

const field = 'px-3 py-1.5 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-sm text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--accent)]';
const label = 'text-sm text-[color:var(--text-primary)]';
const chip = (on: boolean) => `px-3 py-1.5 rounded-full text-xs transition-colors ${on ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)]' : 'bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)]'}`;

function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className='flex items-center justify-between gap-3 min-h-9'><span className={label}>{title}</span>{children}</div>;
}

export function HabitFormDialog({ open, habit, onSubmit, onDismiss }: DialogProps) {
  const { t } = useI18n();
  const title = habit ? t('views.habits.editHabit') : t('views.habits.newHabit');
  return (
    <HalfSheet open={open} onDismiss={onDismiss} title={title} placement='bottom' initialFocus={false}>
      <HabitForm habit={habit} title={title} onSubmit={onSubmit} onCancel={onDismiss} />
    </HalfSheet>
  );
}

function HabitForm({ habit, title, onSubmit, onCancel }: { habit?: Habit; title: string; onSubmit: DialogProps['onSubmit']; onCancel: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(habit?.name ?? '');
  const [schedule, setSchedule] = useState<HabitSchedule>(() => {
    const base = habit?.schedule ?? defaultSchedule;
    return { ...base, startDate: base.startDate || toDateKey(new Date()) };
  });
  const [targetCount, setTargetCount] = useState(habit?.targetCount ?? 1);
  const [reminder, setReminder] = useState(habit?.reminderTime?.slice(0, 5) ?? '');
  const [showReminder, setShowReminder] = useState(Boolean(habit?.reminderTime));
  const [color, setColor] = useState<string>(habit?.color ?? HABIT_COLORS[0]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const colorRow = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const { keyboardInset, availableHeight } = useVisualViewportInset();
  useKeyboardAwareFocus(nameInput, keyboardInset, !habit);
  useCloseTopOverlay(true, onCancel);
  const patch = (next: Partial<HabitSchedule>) => setSchedule((current) => ({ ...current, ...next }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    if (schedule.type === 'custom_days' && !schedule.days.length) { setError(t('views.habits.pickWeekday')); return; }
    setBusy(true);
    setError('');
    try {
      await onSubmit({ id: habit?.id, name: name.trim(), category: habit?.category ?? DEFAULT_HABIT_CATEGORY, color, targetCount, reminderTime: showReminder && reminder ? reminder : null, schedule });
      onCancel();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('views.habits.saveFailed'));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className='px-5 pt-3 pb-5 space-y-3 overflow-y-auto' style={{ paddingBottom: keyboardInset ? keyboardInset + 20 : undefined, maxHeight: availableHeight }}>
      <h2 className='sr-only'>{title}</h2>
      <div className='flex items-center gap-3'>
        <button type='button' aria-label={t('views.habits.pickColor')} onClick={() => colorRow.current?.scrollIntoView({ block: 'nearest' })}
          className='size-9 shrink-0 rounded-full ring-2 ring-offset-2 ring-transparent hover:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] dark:ring-offset-[#17181B] transition-shadow' style={{ backgroundColor: color }} />
        <input ref={nameInput} type='text' value={name} onChange={(e) => setName(e.target.value)} placeholder={t('views.habits.namePlaceholder')} aria-label={t('views.habits.name')}
          className={`${field} flex-1 min-w-0 !py-2`} />
        <button type='button' onClick={onCancel} aria-label={t('views.common.close')} className='p-1 text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'><X className='w-4 h-4' /></button>
      </div>
      <Row title={t('views.habits.frequency')}><HabitFrequencyPicker schedule={schedule} onChange={setSchedule} /></Row>
      <Row title={t('views.habits.target')}>
        <div className='flex items-center gap-2'>
          <button type='button' aria-pressed={targetCount === 1} onClick={() => setTargetCount(1)} className={chip(targetCount === 1)}>{t('views.habits.onceDaily')}</button>
          <button type='button' aria-pressed={targetCount > 1} onClick={() => setTargetCount((n) => Math.max(2, n))} className={chip(targetCount > 1)}>{t('views.habits.multipleDaily')}</button>
        </div>
      </Row>
      {targetCount > 1 && <Row title={t('views.habits.dailyCount')}><Stepper value={targetCount} min={2} max={20} label={t('views.habits.dailyCount')} onChange={setTargetCount} /></Row>}
      <Row title={t('views.habits.startDate')}><input type='date' value={schedule.startDate} onChange={(e) => patch({ startDate: e.target.value })} aria-label={t('views.habits.startDate')} className={field} /></Row>
      <Row title={t('views.habits.duration')}>
        <select value={schedule.durationDays} onChange={(e) => patch({ durationDays: Number(e.target.value) })} aria-label={t('views.habits.duration')} className={field}>
          {DURATION_DAYS.map((days) => <option key={days} value={days}>{days ? formatHabitDays(days) : t('views.habits.forever')}</option>)}
        </select>
      </Row>
      <Row title={t('views.habits.group')}>
        <div className='flex items-center gap-1.5'>
          {SECTIONS.map((section) => <button key={section} type='button' aria-pressed={schedule.section === section} onClick={() => patch({ section })} className={chip(schedule.section === section)}>{habitSectionLabel(section)}</button>)}
        </div>
      </Row>
      <div ref={colorRow} className='space-y-2'>
        <span className={label}>{t('views.common.color')}</span>
        <ColorPicker value={color} onChange={setColor} label={t('views.habits.habitColor')} />
      </div>
      <Row title={t('views.habits.reminder')}>
        {showReminder ? (
          <div className='flex items-center gap-2'>
            <input type='time' value={reminder} onChange={(e) => setReminder(e.target.value)} aria-label={t('views.habits.reminderTime')} className={field} />
            <button type='button' onClick={() => { setReminder(''); setShowReminder(false); }} aria-label={t('views.habits.clearReminder')} className='p-1 text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'><X className='w-3.5 h-3.5' /></button>
          </div>
        ) : (
          <button type='button' onClick={() => { setShowReminder(true); setReminder((r) => r || '09:00'); }} aria-label={t('views.habits.addReminder')}
            className='grid size-7 place-items-center rounded-full border border-dashed border-[#A9ADB6] dark:border-[color:var(--text-muted)] text-[color:var(--text-secondary)] hover:border-[color:var(--accent)] hover:text-[color:var(--accent)] transition-colors'><Plus className='w-3.5 h-3.5' /></button>
        )}
      </Row>
      <Row title={t('views.habits.showInToday')}>
        <button type='button' role='switch' aria-checked={schedule.showInToday} aria-label={t('views.habits.showInTodayLabel')} onClick={() => patch({ showInToday: !schedule.showInToday })}
          className={`relative w-10 h-6 rounded-full transition-colors ${schedule.showInToday ? 'bg-[color:var(--accent)]' : 'bg-[#DCD8CE] dark:bg-[#33353B]'}`}>
          <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${schedule.showInToday ? 'translate-x-4' : ''}`} />
        </button>
      </Row>
      {error && <p role='alert' className='text-xs text-[color:var(--priority-high)]'>{error}</p>}
      <div className='flex justify-end gap-2 pt-1'>
        <button type='button' onClick={onCancel} className='px-4 py-2 rounded-xl text-xs text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]'>{t('views.common.cancel')}</button>
        <button type='submit' disabled={!name.trim() || busy} className='px-5 py-2 rounded-xl bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium disabled:opacity-40 active:scale-[0.97]'>{habit ? t('views.common.save') : t('views.habits.create')}</button>
      </div>
    </form>
  );
}
