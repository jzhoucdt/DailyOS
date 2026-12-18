import { formatMonthYear, formatWeekday, t, useI18n, type MessageKey } from '../i18n';
import { demoLocalKey } from '../demo/demoMode';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { Bell, Check, ChevronLeft, ChevronRight, Clock, Clock3, Keyboard, Repeat2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { JsonObject } from '../types/domain';
import { haptics } from '../lib/haptics';
import { describeRepeat } from '../features/tasks/repeatMeta';
import { joinReminderOffsets, splitReminderOffsets } from '../features/tasks/reminderMeta';
import { useSheetFocus } from './sheetFocus';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';

const UI_SCALE = 1.1;

export interface DateTimeRangeValue {
  date: string;
  startTime: string;
  endTime: string;
  endDate?: string;
  reminderOffsets: number[];
  rrule: JsonObject | null;
}

interface Props {
  open: boolean;
  value: DateTimeRangeValue;
  onChange: (value: DateTimeRangeValue) => void;
  onDismiss: () => void;
  title?: string;
}

const blank: DateTimeRangeValue = { date: '', startTime: '', endTime: '', reminderOffsets: [], rrule: null };
const lunarFormat = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' });
const holidays: Partial<Record<string, MessageKey>> = { '01-01': 'calendar.newYear', '05-01': 'calendar.laborDay', '06-01': 'calendar.childrensDay', '10-01': 'calendar.nationalDay', '12-25': 'calendar.christmas' };
const repeats: { label: string; value: JsonObject | null; subtitle?: string }[] = [
  { get label() { return t('repeat.none'); }, value: null },
  { get label() { return t('repeat.daily'); }, value: { freq: 'daily', interval: 1 } },
  { get label() { return t('repeat.weekly'); }, value: { freq: 'weekly', interval: 1 } },
  { get label() { return t('repeat.monthly'); }, value: { freq: 'monthly', interval: 1 } },
  { get label() { return t('repeat.ebbinghaus'); }, value: { freq: 'ebbinghaus', ebbinghaus_step: 0 }, get subtitle() { return t('repeat.ebbinghausDescription'); } },
  { get label() { return t('repeat.workday'); }, value: { freq: 'workday' } },
  { get label() { return t('repeat.holiday'); }, value: { freq: 'holiday' } },
  { get label() { return t('repeat.lunarMonthly'); }, value: { freq: 'monthly', calendar: 'lunar' } },
  { get label() { return t('repeat.lunarYearly'); }, value: { freq: 'yearly', calendar: 'lunar' } },
];
const reminders = [
  { get label() { return t('tasks.reminderAtStart'); }, value: 0 }, { get label() { return t('tasks.reminder5Minutes'); }, value: 5 },
  { get label() { return t('tasks.reminder15Minutes'); }, value: 15 }, { get label() { return t('tasks.reminder30Minutes'); }, value: 30 },
  { get label() { return t('tasks.reminder1Hour'); }, value: 60 }, { get label() { return t('tasks.reminder1Day'); }, value: 1440 },
];

const iconButton = 'grid size-9 place-items-center rounded-lg text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all';
const primaryButton = 'rounded-lg bg-[color:var(--accent)] text-[color:var(--on-accent)] px-3.5 py-1.5 text-xs font-medium hover:opacity-90 active:scale-[0.97] transition-all';
const choiceBase = 'px-2.5 py-1.5 rounded-lg text-xs font-medium active:scale-[0.97] transition-all';
const activeChoice = 'bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] text-[color:var(--accent)]';
const inactiveChoice = 'text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]';
const border = 'border-[color:var(--border-hairline)]';

const pad = (value: number) => String(value).padStart(2, '0');
const dateKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const toTime = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const fromTime = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const matchingRepeat = (a: JsonObject | null, b: JsonObject | null) => JSON.stringify(a) === JSON.stringify(b);

const lunarDayNames = '初一 初二 初三 初四 初五 初六 初七 初八 初九 初十 十一 十二 十三 十四 十五 十六 十七 十八 十九 二十 廿一 廿二 廿三 廿四 廿五 廿六 廿七 廿八 廿九 三十'.split(' ');
const lunarMonthNames: Record<string, string> = { '一月': '正月', '十一月': '冬月', '十二月': '腊月' };

function lunar(date: Date) {
  const parts = lunarFormat.formatToParts(date);
  const day = Number(parts.find(({ type }) => type === 'day')?.value);
  if (!day) return '';
  if (day === 1) {
    const month = parts.find(({ type }) => type === 'month')?.value ?? '';
    const leap = month.startsWith('闰');
    const base = leap ? month.slice(1) : month;
    if (!base || /\d/.test(base)) return '初一';
    return (leap ? '闰' : '') + (lunarMonthNames[base] ?? base);
  }
  return lunarDayNames[day - 1] ?? '';
}

export function DateTimeRangeSheet({ open, ...props }: Props) {
  if (typeof document === 'undefined') return null;
  return createPortal(<AnimatePresence>{open && <RangePanel key="date-range" {...props} />}</AnimatePresence>, document.body);
}

function RangePanel({ value, onChange, onDismiss, title }: Omit<Props, 'open'>) {
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const present = useIsPresent();
  const backdrop = useBackdropDismiss(present, onDismiss);
  const dialog = useRef<HTMLElement>(null);
  const [draft, setDraft] = useState<DateTimeRangeValue>(() => (value.date ? value : { ...value, date: dateKey(new Date()) }));
  const [month, setMonth] = useState(() => {
    const initial = value.date ? new Date(value.date + 'T12:00:00') : new Date();
    return new Date(initial.getFullYear(), initial.getMonth(), 1);
  });
  const [timeDraft, setTimeDraft] = useState<{ startTime: string; endTime: string }>();
  const [expanded, setExpanded] = useState<'reminder' | 'repeat'>();
  useSheetFocus(dialog, present, onDismiss);
  useCloseTopOverlay(present, onDismiss);

  function commit(next: DateTimeRangeValue) {
    onChange(next);
    onDismiss();
  }

  function moveMonth(offset: number) {
    haptics.fire('tick');
    setMonth((current) => new Date(current.getFullYear(), current.getMonth() + offset, 1));
  }

  const offset = month.getDay();
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((offset + days) / 7) * 7 }, (_, i) => {
    const day = i - offset + 1;
    return day < 1 || day > days ? null : new Date(month.getFullYear(), month.getMonth(), day);
  });
  const timeLabel = [draft.startTime, draft.endTime].filter(Boolean).join(' – ') || t('calendar.allDay');
  const reminderParts = splitReminderOffsets(draft.reminderOffsets);
  const reminderCount = reminderParts.offsets.length + (reminderParts.atEnd ? 1 : 0);
  const reminderBase = reminderCount === 0 ? t('tasks.none') : reminderCount > 1 ? t('tasks.reminderCount', { count: reminderCount })
    : reminderParts.atEnd ? t('tasks.reminderAtEnd') : reminders.find(({ value }) => value === reminderParts.offsets[0])?.label ?? t('tasks.custom');
  const reminderLabel = reminderParts.persistent && reminderCount > 0 ? t('tasks.persistentReminderSummary', { label: reminderBase }) : reminderBase;
  const repeatLabel = describeRepeat(draft.rrule);
  const labels = { hidden: { opacity: 0, y: reduced ? 0 : 4 }, visible: { opacity: 1, y: 0 } };

  const desktop = window.matchMedia?.('(min-width: 768px)').matches ?? false;
  const hidden = desktop ? { opacity: 0, y: 12, scale: .97 } : { y: '100%' };
  return <div className={`fixed inset-0 z-[60] pointer-events-none ${desktop ? 'flex items-center justify-center p-4' : ''}`} inert={!present}>
    <motion.button type="button" tabIndex={-1} className="absolute inset-0 pointer-events-auto bg-[color:color-mix(in_srgb,var(--text-primary)_35%,transparent)] backdrop-blur-sm"
      aria-label={t('tasks.closeDatePicker')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : .18 }} {...backdrop} />
    <motion.section ref={dialog} role="dialog" aria-modal="true" aria-label={title ?? t('tasks.dateTimeRange')} data-sheet-dialog="60" tabIndex={-1}
      className={`${desktop ? 'relative my-auto max-w-[440px] max-h-[86dvh] rounded-2xl shadow-2xl' : 'absolute inset-x-0 bottom-0 max-w-[480px] max-h-[92dvh] rounded-t-2xl border-b-0'} mx-auto flex w-full flex-col overflow-hidden pointer-events-auto border ${border} bg-[color:var(--surface)] text-[color:var(--text-primary)] pb-[env(safe-area-inset-bottom)] shadow-[var(--card-shadow)] focus:outline-none`}
      initial={reduced ? false : hidden} animate={{ y: 0, opacity: 1, scale: 1 }} exit={reduced ? { opacity: 0 } : hidden}
      transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 32 }}>
      <header className={`grid grid-cols-[36px_1fr_36px] items-center px-4 py-2 border-b ${border}`}>
        <button type="button" className={iconButton} aria-label={t('tasks.close')} onClick={onDismiss}><X size={18 * UI_SCALE} /></button>
        <strong className="text-center text-sm font-semibold">{title ?? t('tasks.dateTimeRange')}</strong>
        <button type="button" className={`${iconButton} text-[color:var(--accent)]`} aria-label={t('tasks.confirmDateTime')}
          onClick={() => commit(timeDraft ? { ...draft, date: draft.date || dateKey(new Date()), ...timeDraft } : draft)}>
          <Check size={18 * UI_SCALE} />
        </button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-y-contain px-4 pt-3 pb-5 [scrollbar-width:none]">
        <AnimatePresence initial={false} mode="wait">
          {timeDraft ? (
            <motion.div key="time" variants={labels} initial="hidden" animate="visible" exit="hidden" transition={{ duration: reduced ? 0 : .15 }}>
              <TimeEditor
                date={draft.date || dateKey(new Date())}
                endDate={draft.endDate}
                value={timeDraft}
                onChange={setTimeDraft}
                onDismiss={() => setTimeDraft(undefined)}
                onSave={() => {
                  setDraft((current) => ({ ...current, date: current.date || dateKey(new Date()), ...timeDraft }));
                  setTimeDraft(undefined);
                }}
                onAllDay={() => {
                  setDraft((current) => ({ ...current, startTime: '', endTime: '', endDate: undefined }));
                  setTimeDraft(undefined);
                }}
              />
            </motion.div>
          ) : (
            <motion.div key="date" variants={labels} initial="hidden" animate="visible" exit="hidden" transition={{ duration: reduced ? 0 : .15 }}>
              <div className="flex items-center justify-between gap-2 mb-1">
                <button type="button" className={iconButton} aria-label={t('calendar.previousMonth')} onClick={() => moveMonth(-1)}><ChevronLeft size={16 * UI_SCALE} /></button>
                <strong className="text-sm font-semibold">{formatMonthYear(month)}</strong>
                <button type="button" className={iconButton} aria-label={t('calendar.nextMonth')} onClick={() => moveMonth(1)}><ChevronRight size={16 * UI_SCALE} /></button>
              </div>
              <div className="grid grid-cols-7 gap-0.5" role="group" aria-label={formatMonthYear(month)}>
                {Array.from({ length: 7 }, (_, index) => new Date(2024, 0, index)).map((day, index) => <span key={index} className="grid h-6 place-items-center text-11 text-[color:var(--text-secondary)]">{formatWeekday(day)}</span>)}
                {cells.map((date, index) => {
                  if (!date) return <span key={index} />;
                  const key = dateKey(date);
                  const holiday = holidays[key.slice(5)];
                  const label = holiday ? t(holiday) : lunar(date);
                  const selected = key === draft.date;
                  return <button type="button" key={key} aria-pressed={selected} aria-label={`${key} ${label}`}
                    className={`w-10 h-10 rounded-full mx-auto flex flex-col items-center justify-center gap-0.5 outline-none focus:outline-none leading-none transition-colors active:scale-[0.97] ${selected
                      ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)]'
                      : 'hover:bg-[color:var(--surface-hover)]'}`}
                    onClick={() => setDraft((current) => ({
                      ...current, date: key, endDate: current.endDate && current.endDate > key ? current.endDate : undefined,
                    }))}>
                    <span className="text-13 font-medium leading-none tabular-nums">{date.getDate()}</span>
                    <span className={`text-10 leading-none ${selected ? 'text-white/85' : 'text-[color:var(--text-secondary)]'}`}>{label}</span>
                  </button>;
                })}
              </div>
              <div className={`mt-3 rounded-xl border ${border} bg-[color:var(--surface-inset)] px-3`}>
                <RangeRow icon={<Clock3 size={16 * UI_SCALE} />} label={t('calendar.time')} value={timeLabel} onClick={() => setTimeDraft({
                  startTime: draft.startTime || '09:00', endTime: draft.endTime || toTime((fromTime(draft.startTime || '09:00') + 60) % 1440),
                })} />
                <div className={`border-t ${border}`}>
                  <RangeRow icon={<Bell size={16 * UI_SCALE} />} label={t('tasks.reminder')} value={reminderLabel} expanded={expanded === 'reminder'}
                    onClick={() => setExpanded(expanded === 'reminder' ? undefined : 'reminder')} />
                  {expanded === 'reminder' && <div className="flex flex-wrap gap-1 pb-2.5">
                    <button type="button" aria-pressed={reminderParts.atEnd} className={`${choiceBase} ${reminderParts.atEnd ? activeChoice : inactiveChoice}`}
                      onClick={() => setDraft((current) => { const parts = splitReminderOffsets(current.reminderOffsets); return { ...current, reminderOffsets: joinReminderOffsets({ ...parts, atEnd: !parts.atEnd }) }; })}>{t('tasks.reminderEndOption')}</button>
                    <button type="button" aria-pressed={reminderParts.persistent} disabled={reminderCount === 0} className={`${choiceBase} ${reminderParts.persistent ? activeChoice : inactiveChoice} disabled:opacity-40`}
                      onClick={() => setDraft((current) => { const parts = splitReminderOffsets(current.reminderOffsets); return { ...current, reminderOffsets: joinReminderOffsets({ ...parts, persistent: !parts.persistent }) }; })}>{t('tasks.persistentReminder')}</button>
                    {[{ get label() { return t('tasks.noReminder'); }, value: null }, ...reminders].map((reminder) => {
                      const selected = reminder.value === null ? reminderCount === 0 : reminderParts.offsets.includes(reminder.value);
                      return <button type="button" key={reminder.label} aria-pressed={selected}
                        className={`${choiceBase} ${selected ? activeChoice : inactiveChoice}`}
                        onClick={() => setDraft((current) => {
                          const value = reminder.value;
                          if (value === null) return { ...current, reminderOffsets: [] };
                          const parts = splitReminderOffsets(current.reminderOffsets);
                          const offsets = parts.offsets.includes(value) ? parts.offsets.filter((item) => item !== value) : [...parts.offsets, value];
                          return { ...current, reminderOffsets: joinReminderOffsets({ ...parts, offsets }) };
                        })}>{reminder.label}</button>;
                    })}
                  </div>}
                </div>
                <div className={`border-t ${border}`}>
                  <RangeRow icon={<Repeat2 size={16 * UI_SCALE} />} label={t('repeat.label')} value={repeatLabel} expanded={expanded === 'repeat'}
                    onClick={() => setExpanded(expanded === 'repeat' ? undefined : 'repeat')} />
                  {expanded === 'repeat' && <div className="flex flex-wrap gap-1 pb-2.5">
                    {repeats.map((repeat) => {
                      const selected = matchingRepeat(repeat.value, draft.rrule);
                      return <button type="button" key={repeat.label} aria-pressed={selected}
                        className={`${choiceBase} ${selected ? activeChoice : inactiveChoice}`}
                        title={repeat.subtitle}
                        onClick={() => setDraft((current) => ({ ...current, rrule: repeat.value }))}>{repeat.label}{repeat.subtitle && <span className="ml-1 text-10 font-normal opacity-70">{repeat.subtitle}</span>}</button>;
                    })}
                  </div>}
                </div>
              </div>
              <button type="button" onClick={() => commit(blank)}
                className="mx-auto mt-3 block px-4 py-1.5 rounded-lg text-xs font-medium bg-[color:color-mix(in_srgb,var(--priority-high)_10%,transparent)] text-[color:var(--priority-high)] hover:bg-[color:color-mix(in_srgb,var(--priority-high)_15%,transparent)] active:scale-[0.97] transition-all">
                {t('tasks.clear')}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.section>
  </div>;
}

function RangeRow({ icon, label, value, expanded, onClick }: { icon: ReactNode; label: string; value: string; expanded?: boolean; onClick: () => void }) {
  return <button type="button" onClick={onClick} aria-expanded={expanded}
    className="flex min-h-11 w-full items-center justify-between gap-2 text-left transition-colors active:scale-[0.98]">
    <span className="flex items-center gap-2 text-13 text-[color:var(--text-primary)]">{icon}{label}</span>
    <span className="flex items-center gap-1 text-xs text-[color:var(--text-secondary)] tabular-nums">
      {value}<ChevronRight size={14 * UI_SCALE} className={expanded ? 'rotate-90' : ''} />
    </span>
  </button>;
}

type RangeTimes = { startTime: string; endTime: string };
type PickerMode = 'dial' | 'wheel';
const pickerModeKey = demoLocalKey('dailyos.timePickerMode');
function readPickerMode(): PickerMode {
  try { return window.localStorage.getItem(pickerModeKey) === 'wheel' ? 'wheel' : 'dial'; } catch { return 'dial'; }
}
function writePickerMode(mode: PickerMode) {
  try { window.localStorage.setItem(pickerModeKey, mode); } catch { /* storage unavailable */ }
}
function TimeEditor({ date, endDate, value, onChange, onDismiss, onSave, onAllDay }: {
  date: string;
  endDate?: string;
  value: RangeTimes;
  onChange: (value: RangeTimes) => void;
  onDismiss: () => void;
  onSave: () => void;
  onAllDay: () => void;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<PickerMode>(readPickerMode);
  const [edge, setEdge] = useState<keyof RangeTimes>('startTime');
  const [unit, setUnit] = useState<'hour' | 'minute'>('hour');
  const switchEdge = (item: keyof RangeTimes) => { setEdge(item); setUnit('hour'); };
  const switchMode = (next: PickerMode) => { setMode(next); writePickerMode(next); setUnit('hour'); };
  const minutes = fromTime(value[edge]);
  const rawDuration = fromTime(value.endTime) - fromTime(value.startTime);
  const dayDifference = endDate ? Math.round((Date.parse(endDate) - Date.parse(date)) / 86400000) : 0;
  const duration = rawDuration + (dayDifference || (rawDuration < 0 ? 1 : 0)) * 1440;
  const setTime = (next: number) => {
    if (edge === 'startTime') {
      const endMinutes = fromTime(value.endTime);
      const multiDay = dayDifference > 0;
      const endTime = !multiDay && endMinutes <= next ? toTime(Math.min(next + 60, 23 * 60 + 55)) : value.endTime;
      onChange({ startTime: toTime(next), endTime });
      return;
    }
    onChange({ ...value, [edge]: toTime(next) });
  };

  return <>
    <div className="flex items-center justify-between gap-2 mb-2.5">
      <button type="button" onClick={onDismiss} className="flex items-center text-xs text-[color:var(--text-secondary)]">
        <ChevronLeft size={16 * UI_SCALE} />{t('tasks.backToDate')}
      </button>
    </div>
    <div className="grid grid-cols-2 gap-2">
      {(['startTime', 'endTime'] as const).map((item) => (
        <button type="button" key={item} aria-pressed={edge === item} onClick={() => switchEdge(item)}
          className={`grid gap-0.5 rounded-xl border ${border} px-3 py-2 text-left text-11 ${edge === item ? activeChoice : inactiveChoice}`}>
          {item === 'startTime' ? t('tasks.startTime') : t('tasks.endTime')}
          <strong className="text-sm tabular-nums">{value[item]}</strong>
        </button>
      ))}
    </div>
    <div className="grid justify-items-center gap-1 pt-3 pb-2">
      <div className="flex items-center justify-center gap-1 font-mono-num text-4xl font-semibold tabular-nums" role="group" aria-label={t('calendar.time')}>
        <button type="button" aria-label={t('tasks.chooseHour')} aria-pressed={mode === 'dial' && unit === 'hour'} onClick={() => setUnit('hour')}
          className={`rounded-lg px-2 py-0.5 outline-none active:scale-[0.97] transition-colors ${mode === 'wheel' || unit === 'hour' ? 'text-[color:var(--accent)]' : 'text-[color:color-mix(in_srgb,var(--accent)_40%,transparent)] dark:text-[color:color-mix(in_srgb,var(--accent)_40%,transparent)]'}`}>{pad(Math.floor(minutes / 60))}</button>
        <span className="text-[color:var(--text-secondary)]">:</span>
        <button type="button" aria-label={t('tasks.chooseMinute')} aria-pressed={mode === 'dial' && unit === 'minute'} onClick={() => setUnit('minute')}
          className={`rounded-lg px-2 py-0.5 outline-none active:scale-[0.97] transition-colors ${mode === 'wheel' || unit === 'minute' ? 'text-[color:var(--accent)]' : 'text-[color:color-mix(in_srgb,var(--accent)_40%,transparent)] dark:text-[color:color-mix(in_srgb,var(--accent)_40%,transparent)]'}`}>{pad(minutes % 60)}</button>
      </div>
      <span className="text-11 text-[color:var(--text-secondary)] tabular-nums">{date} · {Math.floor(duration / 60)}h{pad(duration % 60)}</span>
    </div>
    {mode === 'wheel' ? <div className="relative flex items-center justify-center gap-3" key={edge}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-6 top-1/2 h-9 -translate-y-1/2 rounded-lg bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)]" />
      <TimeWheel label={t('tasks.hour')} count={24} value={Math.floor(minutes / 60)} onChange={(hour) => setTime(hour * 60 + minutes % 60)} />
      <span className="text-sm text-[color:var(--text-secondary)]">:</span>
      <TimeWheel label={t('tasks.minute')} count={60} value={minutes % 60} onChange={(minute) => setTime(Math.floor(minutes / 60) * 60 + minute)} />
    </div> : <ClockDial key={edge} minutes={minutes} unit={unit} onUnitChange={setUnit} onChange={setTime} />}
    <div className={`mt-3 flex items-center justify-between gap-2 border-t ${border} pt-3`}>
      <div className="flex items-center gap-1">
        <button type="button" className={iconButton} aria-label={mode === 'dial' ? t('tasks.useWheel') : t('tasks.useDial')}
          title={mode === 'dial' ? t('tasks.useWheel') : t('tasks.useDial')} onClick={() => switchMode(mode === 'dial' ? 'wheel' : 'dial')}>
          {mode === 'dial' ? <Keyboard size={18 * UI_SCALE} /> : <Clock size={18 * UI_SCALE} />}
        </button>
        <button type="button" onClick={onAllDay} className={`${choiceBase} ${inactiveChoice}`}>{t('calendar.allDay')}</button>
      </div>
      <button type="button" onClick={edge === 'startTime' ? () => switchEdge('endTime') : onSave} className={primaryButton}>
        {edge === 'startTime' ? t('tasks.next') : t('tasks.done')}
      </button>
    </div>
  </>;
}

const wheelRowHeight = 36;
function TimeWheel({ label, count, value, onChange }: { label: string; count: number; value: number; onChange: (value: number) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const initial = useRef(value);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = initial.current * wheelRowHeight;
  }, []);

  function select(next: number, scroll = false) {
    if (scroll && list.current) list.current.scrollTop = next * wheelRowHeight;
    if (next === value) return;
    haptics.fire('tick');
    onChange(next);
  }

  return <div ref={list} role="listbox" aria-label={label}
    className="h-[180px] w-20 snap-y snap-mandatory overflow-y-auto overscroll-contain py-[72px] [scrollbar-width:none] [mask-image:linear-gradient(transparent,#000_25%,#000_75%,transparent)]"
    onScroll={(event) => select(Math.max(0, Math.min(count - 1, Math.round(event.currentTarget.scrollTop / wheelRowHeight))))}>
    {Array.from({ length: count }, (_, item) => <button key={item} type="button" role="option" aria-selected={item === value}
      tabIndex={item === value ? 0 : -1}
      className={`grid h-9 w-full snap-center place-items-center rounded-lg text-sm tabular-nums ${item === value ? activeChoice : inactiveChoice}`}
      onClick={() => select(item, true)}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const next = Math.max(0, Math.min(count - 1, item + (event.key === 'ArrowUp' ? -1 : 1)));
        select(next, true);
        (list.current?.children[next] as HTMLElement | undefined)?.focus({ preventScroll: true });
      }}>{pad(item)}</button>)}
  </div>;
}

type DialDrag = { id: number; startX: number; startY: number; x: number; y: number; fine: boolean; timer?: number };
const dialInner = 72;
const dialOuter = 103;

function ClockDial({ minutes, unit, onUnitChange, onChange }: {
  minutes: number;
  unit: 'hour' | 'minute';
  onUnitChange: (unit: 'hour' | 'minute') => void;
  onChange: (minutes: number) => void;
}) {
  const { t } = useI18n();
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const drag = useRef<DialDrag | null>(null);
  useEffect(() => () => window.clearTimeout(drag.current?.timer), []);
  const isOuter = hour === 0 || hour > 12;
  const handRadius = unit === 'hour' ? (isOuter ? dialOuter : dialInner) : 98;
  const angle = (unit === 'hour' ? hour % 12 * 30 : minute * 6) * Math.PI / 180;
  const handX = 120 + Math.sin(angle) * handRadius;
  const handY = 120 - Math.cos(angle) * handRadius;

  function select(next: number) {
    if (next === minutes) return;
    haptics.fire('tick');
    onChange(next);
  }

  function apply(svg: SVGSVGElement, clientX: number, clientY: number, fine: boolean) {
    const bounds = svg.getBoundingClientRect();
    const dx = clientX - bounds.left - bounds.width / 2;
    const dy = clientY - bounds.top - bounds.height / 2;
    const relativeRadius = Math.hypot(dx, dy) / (bounds.width / 2);
    if (relativeRadius < .2) return;
    const degrees = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
    if (unit === 'hour') {
      const position = Math.round(degrees / 30) % 12;
      const onOuter = relativeRadius > .73;
      const selected = onOuter ? (position === 0 ? 0 : position + 12) : (position === 0 ? 12 : position);
      select(selected * 60 + minute);
      return;
    }
    const next = fine ? Math.round(degrees / 6) % 60 : Math.round(degrees / 30) * 5 % 60;
    select(hour * 60 + next);
  }

  function dialDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    const svg = event.currentTarget;
    window.clearTimeout(drag.current?.timer);
    svg.setPointerCapture(event.pointerId);
    const state: DialDrag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, fine: false };
    drag.current = state;
    apply(svg, event.clientX, event.clientY, false);
    if (unit === 'minute') state.timer = window.setTimeout(() => {
      state.fine = true;
      apply(svg, state.x, state.y, true);
    }, 180);
  }

  function dialMove(event: PointerEvent<SVGSVGElement>) {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    state.x = event.clientX;
    state.y = event.clientY;
    if (unit === 'minute' && !state.fine && Math.hypot(event.clientX - state.startX, event.clientY - state.startY) > 4) {
      state.fine = true;
      window.clearTimeout(state.timer);
    }
    apply(event.currentTarget, event.clientX, event.clientY, state.fine);
  }

  function dialFinish(event: PointerEvent<SVGSVGElement>, cancelled: boolean) {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    window.clearTimeout(state.timer);
    drag.current = null;
    if (cancelled) return;
    apply(event.currentTarget, event.clientX, event.clientY, state.fine);
    if (unit === 'hour') onUnitChange('minute');
  }

  return <div className="flex items-center justify-center">
    <svg viewBox="0 0 240 240" className="w-full max-w-[260px] min-w-0 touch-none select-none outline-none focus:outline-none"
      role="slider" tabIndex={0} aria-label={unit === 'hour' ? t('tasks.hourDial') : t('tasks.minuteDial')}
      aria-valuemin={0} aria-valuemax={unit === 'hour' ? 23 : 59} aria-valuenow={unit === 'hour' ? hour : minute}
      onPointerDown={dialDown}
      onPointerMove={dialMove}
      onPointerUp={(event) => dialFinish(event, false)}
      onPointerCancel={(event) => dialFinish(event, true)}
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const step = event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 1 : -1;
        if (unit === 'hour') select(((hour + step + 24) % 24) * 60 + minute);
        else select(hour * 60 + (minute + step + 60) % 60);
      }}>
      {unit === 'hour'
        ? [dialInner, dialOuter].map((r) => <circle key={r} cx="120" cy="120" r={r} className="fill-none stroke-[color:var(--border-hairline)]" />)
        : <circle cx="120" cy="120" r="98" className="fill-none stroke-[color:var(--border-hairline)]" />}
      <line x1="120" y1="120" x2={handX} y2={handY} className="stroke-[color:var(--accent)]" strokeLinecap="round" strokeWidth="2" />
      <circle cx={handX} cy={handY} r={16} className={unit === 'minute' && minute % 5 !== 0 ? 'fill-[color:color-mix(in_srgb,var(--accent)_25%,transparent)] dark:fill-[color:color-mix(in_srgb,var(--accent)_30%,transparent)]' : 'fill-[color:var(--accent)]'} />
      {unit === 'minute' && minute % 5 !== 0 && <circle cx={handX} cy={handY} r={3} className="fill-[color:var(--accent)]" />}
      {Array.from({ length: unit === 'hour' ? 24 : 12 }, (_, item) => {
        const pos = item % 12;
        const outer = unit === 'hour' && item >= 12;
        const value = unit === 'hour' ? (outer ? (pos === 0 ? 0 : 12 + pos) : (pos === 0 ? 12 : pos)) : pos * 5;
        const ring = unit === 'minute' ? 98 : outer ? dialOuter : dialInner;
        const x = 120 + Math.sin(pos * Math.PI / 6) * ring;
        const y = 120 - Math.cos(pos * Math.PI / 6) * ring;
        const selected = unit === 'hour' ? hour === value : minute === value;
        return <text key={`${unit}-${item}`} x={x} y={y + 4} textAnchor="middle"
          className={`pointer-events-none text-11 tabular-nums ${selected ? 'fill-white font-semibold' : 'fill-[color:var(--text-secondary)] dark:fill-[color:var(--text-secondary)]'}`}>{pad(value)}</text>;
      })}
      <circle cx="120" cy="120" r="4" className="fill-[color:var(--accent)]" />
    </svg>
  </div>;
}
