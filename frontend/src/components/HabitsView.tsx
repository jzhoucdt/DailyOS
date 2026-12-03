import { useI18n } from '../i18n';
import React, { useState, useSyncExternalStore } from 'react';
import type { Habit } from '../types';
import type { HabitCheckin } from '../types/domain';
import { HalfSheet } from './HalfSheet';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';
import { HabitFormDialog, type HabitFormInput } from '../features/habits/HabitFormDialog';
import { HabitListPane, type HabitTab } from '../features/habits/HabitListPane';
import { HabitDetailPane } from '../features/habits/HabitDetailPane';

interface HabitsViewProps {
  /** Every habit, active and archived. */
  habits: Habit[];
  days: Date[];
  checkins: HabitCheckin[];
  now: Date;
  onToggleDate: (habitId: string, date: string) => void;
  onSaveHabit: (input: HabitFormInput) => void | Promise<void>;
  onSetArchived: (habitId: string, archived: boolean) => void;
  onDeleteHabit: (habitId: string) => void;
  isMobile?: boolean;
}

const desktopQuery = '(min-width: 1024px)';
const subscribeDesktop = (listener: () => void) => {
  const media = window.matchMedia?.(desktopQuery);
  media?.addEventListener('change', listener);
  return () => media?.removeEventListener('change', listener);
};
const getDesktop = () => window.matchMedia?.(desktopQuery).matches ?? false;

type FormState = { habit?: Habit } | null;

export const HabitsView: React.FC<HabitsViewProps> = ({
  habits, days, checkins, now, onToggleDate, onSaveHabit, onSetArchived, onDeleteHabit, isMobile = false,
}) => {
  const { t } = useI18n();
  const docked = useSyncExternalStore(subscribeDesktop, getDesktop, () => false);
  const [tab, setTab] = useState<HabitTab>('active');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState<FormState>(null);
  useCloseTopOverlay(!docked && drawerOpen && form === null, () => setDrawerOpen(false));

  const visible = habits.filter((habit) => Boolean(habit.archived) === (tab === 'archived'));
  const selected = visible.find((habit) => habit.id === selectedId) ?? (docked ? visible[0] : undefined);

  const select = (id: string) => { setSelectedId(id); setDrawerOpen(true); };
  const archive = (habit: Habit) => { onSetArchived(habit.id, !habit.archived); setDrawerOpen(false); };
  const remove = (habit: Habit) => { onDeleteHabit(habit.id); setSelectedId(null); setDrawerOpen(false); };
  const edit = (habit: Habit) => { setDrawerOpen(false); setForm({ habit }); };

  const detail = (onClose?: () => void) => selected && (
    <HabitDetailPane key={selected.id} habit={selected} checkins={checkins} now={now} onToggleDate={onToggleDate}
      onToggleArchive={archive} onEdit={edit} onDelete={remove} onClose={onClose} />
  );

  return (
    <div className={`flex-1 flex h-full min-w-0 ${isMobile ? 'pb-20' : ''}`}>
      <div className={`flex-1 min-w-0 overflow-y-auto ${isMobile ? 'px-4 pt-3 pb-6' : 'px-7 py-6'} ${docked ? 'max-w-[460px] border-r border-[color:var(--border-hairline)]' : ''}`}>
        <HabitListPane habits={visible} days={days} checkins={checkins} selectedId={selected?.id ?? null} tab={tab}
          onTab={(next) => { setTab(next); setSelectedId(null); }} onSelect={select} onToggleDate={onToggleDate}
          onAdd={() => setForm({})} />
      </div>

      {docked && (
        <div className="flex-1 min-w-0 overflow-y-auto bg-[#FAFAFA]/60 dark:bg-[#1C1B19]">
          {selected ? detail() : (
            <div className="h-full flex items-center justify-center text-sm text-[color:var(--text-muted)]">{t('views.habits.selectHabit')}</div>
          )}
        </div>
      )}

      {!docked && (
        <HalfSheet open={drawerOpen && Boolean(selected)} onDismiss={() => setDrawerOpen(false)} title={t('views.habits.details')} initialFocus={false}>
          {detail(() => setDrawerOpen(false))}
        </HalfSheet>
      )}

      <HabitFormDialog open={form !== null} habit={form?.habit} onSubmit={onSaveHabit} onDismiss={() => setForm(null)} />
    </div>
  );
};
