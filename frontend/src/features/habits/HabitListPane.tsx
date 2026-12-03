import { formatDate, useI18n } from '../../i18n';
import { useState } from 'react';
import { Check, ChevronDown, Plus } from 'lucide-react';
import type { Habit } from '../../types';
import type { HabitCheckin } from '../../types/domain';
import { dayKey } from '../../utils/viewData';
import { checkinDates } from './habitStats';
import { isScheduledOn } from './habitSchedule';

export type HabitTab = 'active' | 'archived';
const TAB_LABEL = { active: 'views.habits.active', archived: 'views.habits.archived' } as const satisfies Record<HabitTab, string>;
const RING_R = 11;
const RING_C = 2 * Math.PI * RING_R;

interface DayRingProps { date: Date; today: boolean; scheduledCount: number; completedCount: number; }

/** 4-state day indicator: none scheduled (hatched), pending (hollow ring), partial (arc ring), complete (filled + check). */
function DayRing({ date, today, scheduledCount, completedCount }: DayRingProps) {
  const { t } = useI18n();
  const hatchId = `habit-hatch-${dayKey(date)}`;
  const state = scheduledCount === 0 ? 'none' : completedCount >= scheduledCount ? 'done' : completedCount > 0 ? 'partial' : 'pending';
  const fraction = scheduledCount ? Math.min(1, completedCount / scheduledCount) : 0;
  return (
    <span data-ring-state={state} className="relative w-7 h-7 flex items-center justify-center" title={`${completedCount}/${scheduledCount}`}>
      <svg viewBox="0 0 28 28" className="absolute inset-0 size-full" aria-hidden="true">
        {state === 'none' && (
          <>
            <defs>
              <pattern id={hatchId} width="3.5" height="3.5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <line x1="0" y1="0" x2="0" y2="3.5" strokeWidth="1.2" className="stroke-[#D9DCE2] dark:stroke-[#33353B]" />
              </pattern>
            </defs>
            <circle cx="14" cy="14" r={RING_R} fill={`url(#${hatchId})`} strokeWidth="1.5" className="stroke-[#DEE0E3] dark:stroke-[#33353B]" />
          </>
        )}
        {state === 'pending' && (
          <circle cx="14" cy="14" r={RING_R} fill="none" strokeWidth="2" className="stroke-[#DEE0E3] dark:stroke-[#33353B]" />
        )}
        {state === 'partial' && (
          <g transform="rotate(-90 14 14)">
            <circle cx="14" cy="14" r={RING_R} fill="none" strokeWidth="2.5" className="stroke-[color:var(--border-hairline)]" />
            <circle cx="14" cy="14" r={RING_R} fill="none" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={RING_C} strokeDashoffset={RING_C * (1 - fraction)} className="stroke-[color:var(--accent)]" />
          </g>
        )}
        {state === 'done' && <circle cx="14" cy="14" r="13" className="fill-[color:var(--accent)]" />}
      </svg>
      {state === 'done' ? (
        <Check className="relative w-3.5 h-3.5 text-white stroke-[3]" aria-label={t('views.common.completed')} />
      ) : (
        <span className={`habit-day-number relative text-10 tabular-nums ${today ? 'font-semibold text-[color:var(--accent)]' : 'text-[color:var(--text-secondary)]'}`}>{date.getDate()}</span>
      )}
    </span>
  );
}

interface Props {
  habits: Habit[];
  days: Date[];
  checkins: HabitCheckin[];
  selectedId: string | null;
  tab: HabitTab;
  onTab: (tab: HabitTab) => void;
  onSelect: (id: string) => void;
  onToggleDate: (id: string, date: string) => void;
  onAdd: () => void;
}

export function HabitListPane({ habits, days, checkins, selectedId, tab, onTab, onSelect, onToggleDate, onAdd }: Props) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const todayIndex = days.length - 1;

  return (
    <div className="flex flex-col gap-3 min-w-0">
      <div className="relative flex items-center justify-between">
        <button type="button" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}
          className="inline-flex items-center gap-1 text-22 font-semibold tracking-tight text-[color:var(--text-primary)]">
          {t('views.nav.habits')}<ChevronDown className="w-4 h-4 text-[color:var(--text-secondary)]" />
          <span className="ml-1.5 text-xs font-normal text-[color:var(--text-secondary)]">{t(TAB_LABEL[tab])}</span>
        </button>
        <button type="button" onClick={onAdd} aria-label={t('views.habits.newHabit')} title={t('views.habits.newHabit')}
          className="w-8 h-8 rounded-xl bg-[color:var(--accent)] text-[color:var(--on-accent)] flex items-center justify-center hover:opacity-95 active:scale-[0.95] transition-all">
          <Plus className="w-4 h-4" />
        </button>
        {menuOpen && (
          <div role="menu" className="absolute left-0 top-full mt-1 z-20 w-32 rounded-xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] py-1">
            {(['active', 'archived'] as const).map((item) => (
              <button key={item} type="button" role="menuitemradio" aria-checked={tab === item} onClick={() => { onTab(item); setMenuOpen(false); }}
                className={`w-full flex items-center justify-between px-3 py-2 text-xs hover:bg-[color:var(--surface-hover)] ${tab === item ? 'text-[color:var(--accent)] font-medium' : 'text-[color:var(--text-primary)]'}`}>
                {t(TAB_LABEL[item])}{tab === item && <Check className="w-3.5 h-3.5" />}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-7 gap-1 px-[calc(13*var(--u))]">
        {days.map((date, index) => {
          const today = index === todayIndex;
          const scheduledHabits = habits.filter((habit) => habit.weekHistory[index] || !habit.schedule || isScheduledOn(habit.schedule, date));
          const scheduledCount = scheduledHabits.length;
          const completedCount = scheduledHabits.filter((habit) => habit.weekHistory[index]).length;
          return (
            <div key={dayKey(date)} className="flex flex-col items-center gap-1">
              <span className={`text-10 ${today ? 'font-semibold text-[color:var(--accent)]' : 'text-[color:var(--text-muted)]'}`}>
                {today ? t('views.habits.todayShort') : formatDate(date, { weekday: 'short' })}
              </span>
              <DayRing date={date} today={today} scheduledCount={scheduledCount} completedCount={completedCount} />
            </div>
          );
        })}
      </div>

      {habits.length === 0 ? (
        <div className="rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] py-12 px-6 text-center text-xs text-[color:var(--text-muted)]">
          {tab === 'active' ? t('views.habits.emptyActive') : t('views.habits.emptyArchived')}
        </div>
      ) : habits.map((habit) => {
        const total = checkinDates(checkins, habit.id).size;
        const selected = habit.id === selectedId;
        return (
          <div key={habit.id} onClick={() => onSelect(habit.id)}
            className={`rounded-2xl border px-3 py-3 space-y-2.5 cursor-pointer transition-colors ${selected ? 'bg-[color:color-mix(in_srgb,var(--accent)_6%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] border-[color:color-mix(in_srgb,var(--accent)_40%,transparent)] dark:border-[color:color-mix(in_srgb,var(--accent)_40%,transparent)]' : 'bg-[color:var(--surface)] border-[color:var(--border-hairline)] hover:border-[#DEE0E3] dark:hover:border-[#423F39]'}`}>
            <button type="button" onClick={() => onSelect(habit.id)} aria-pressed={selected} className="w-full flex items-center gap-3 text-left">
              <span className="w-9 h-9 rounded-full flex items-center justify-center text-white text-sm font-semibold shrink-0" style={{ backgroundColor: habit.color }}>{habit.name.slice(0, 1)}</span>
              <span className="min-w-0">
                <span className="block text-14 font-semibold text-[color:var(--text-primary)] truncate">{habit.name}</span>
                <span className="block text-11 text-[color:var(--text-muted)] tabular-nums">{t('views.habits.streakSummary', { total, streak: habit.streak })}</span>
              </span>
            </button>
            <div className="grid grid-cols-7 gap-1">
              {days.map((date, index) => {
                const done = habit.weekHistory[index] === true;
                return (
                  <button key={dayKey(date)} type="button" aria-pressed={done} aria-label={t('views.habits.checkinNamedDate', { name: habit.name, date: formatDate(date, { month: 'short', day: 'numeric' }) })}
                    onClick={(event) => { event.stopPropagation(); onToggleDate(habit.id, dayKey(date)); }}
                    className="flex items-center justify-center py-0.5 active:scale-[0.92] transition-transform">
                    <span className={`w-6 h-6 rounded-full flex items-center justify-center ${done ? '' : 'border border-[#DCD8CE] dark:border-[#33353B]'}`} style={done ? { backgroundColor: habit.color } : undefined}>
                      {done && <Check className="w-3.5 h-3.5 text-white stroke-[2.5]" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
