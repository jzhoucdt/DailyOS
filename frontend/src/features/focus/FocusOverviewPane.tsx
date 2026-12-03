import { t, useI18n } from '../../i18n';
import type { Habit, Task } from '../../types';
import type { FocusSession } from '../../types/domain';
import { focusOverview, formatDuration, groupSessionsByDay, sessionClockRange } from './focusStats';

interface Props {
  sessions: FocusSession[];
  tasks: Task[];
  habits: Habit[];
  /** session id -> habit id (local links). */
  habitLinks: Record<string, string>;
  onOpen: (session: FocusSession) => void;
}

export function sessionTitle(session: FocusSession, tasks: Task[], habits: Habit[], habitLinks: Record<string, string>): string {
  if (session.taskId) return tasks.find((task) => task.id === session.taskId)?.title ?? t('views.focus.linkedTask');
  const habitId = habitLinks[session.id];
  if (habitId) return habits.find((habit) => habit.id === habitId)?.name ?? t('views.focus.linkedHabit');
  return t('views.focus.freeFocus');
}

export function FocusOverviewPane({ sessions, tasks, habits, habitLinks, onOpen }: Props) {
  const { t } = useI18n();
  const overview = focusOverview(sessions);
  const groups = groupSessionsByDay(sessions);
  const cards = [
    { label: t('views.focus.todayPomodoros'), value: String(overview.todayCount) },
    { label: t('views.focus.todayDuration'), value: formatDuration(overview.todaySeconds, true) },
    { label: t('views.focus.totalPomodoros'), value: String(overview.totalCount) },
    { label: t('views.focus.totalDuration'), value: formatDuration(overview.totalSeconds, true) },
  ];

  return (
    <div className="space-y-6 min-w-0">
      <section>
        <h2 className="text-sm font-semibold text-[color:var(--text-primary)] mb-3">{t('views.focus.overview')}</h2>
        <div className="grid grid-cols-2 gap-3">
          {cards.map((card) => (
            <div key={card.label} className="rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] px-4 py-3.5">
              <p className="text-11-5 text-[color:var(--text-secondary)]">{card.label}</p>
              <p className="mt-1 text-22 font-semibold tabular-nums tracking-tight text-[color:var(--text-primary)]">{card.value}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold text-[color:var(--text-primary)] mb-3">{t('views.focus.history')}</h2>
        {groups.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-[color:var(--border-hairline)] py-10 text-center text-xs text-[color:var(--text-muted)]">{t('views.focus.emptyHistory')}</p>
        ) : groups.map((group) => (
          <div key={group.day} className="mb-5 last:mb-0">
            <p className="mb-2 text-xs font-medium text-[color:var(--text-secondary)]">{group.label}</p>
            <ul className="relative ml-1.5 border-l border-[color:var(--border-hairline)] space-y-1">
              {group.sessions.map((session) => {
                const range = sessionClockRange(session);
                return (
                  <li key={session.id} className="relative pl-4">
                    <span aria-hidden="true" className="absolute -left-[4.5px] top-4 w-2 h-2 rounded-full bg-[color:var(--accent)]" />
                    <button type="button" onClick={() => onOpen(session)}
                      className="w-full text-left rounded-xl px-3 py-2.5 hover:bg-[color:var(--surface-hover)] active:scale-[0.99] transition-all">
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-xs tabular-nums text-[color:var(--text-secondary)]">{range.start} - {range.end}</span>
                        <span className="text-xs font-semibold tabular-nums text-[color:var(--accent)]">{formatDuration(session.actualSeconds)}</span>
                      </span>
                      <span className="mt-0.5 block text-13-5 font-medium text-[color:var(--text-primary)] truncate">{sessionTitle(session, tasks, habits, habitLinks)}</span>
                      {session.note && <span className="mt-0.5 block text-xs text-[color:var(--text-muted)] truncate">{session.note}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}
