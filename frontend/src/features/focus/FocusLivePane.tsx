import { useI18n } from '../../i18n';
import type { Task } from '../../types';
import type { FocusSession } from '../../types/domain';
import { currentDate } from '../tasks/taskData';
import { clockTime } from '../calendar/timeline';
import { focusElapsed } from './focusClock';

interface Props {
  session: FocusSession;
  now: number;
  tasks: Task[];
  note: string;
  onNoteChange: (note: string) => void;
}

const HOUR_HEIGHT = 52;
const HOURS_BEFORE = 2;
const HOURS_SPAN = 6;

/** Task start minute today, parsed from the `dueLabel` clock (e.g. `Today · 18:00`). */
function taskMinute(task: Task, today: string): number | null {
  if (task.dueDate !== today || task.completed) return null;
  const match = /(\d{1,2}):(\d{2})/.exec(task.dueLabel);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function FocusLivePane({ session, now, tasks, note, onNoteChange }: Props) {
  const { t } = useI18n();
  const date = new Date(now);
  const nowMinute = date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
  const firstHour = Math.max(0, Math.min(24 - HOURS_SPAN, date.getHours() - HOURS_BEFORE));
  const top = (minute: number) => (minute / 60 - firstHour) * HOUR_HEIGHT;
  const elapsedMinutes = focusElapsed(session, now) / 60;
  const blockStart = Math.max(firstHour * 60, nowMinute - elapsedMinutes);
  const today = currentDate();
  const visibleTasks = tasks
    .map((task) => ({ task, minute: taskMinute(task, today) }))
    .filter((item): item is { task: Task; minute: number } => item.minute !== null && item.minute >= firstHour * 60 && item.minute < (firstHour + HOURS_SPAN) * 60);

  return (
    <div className="flex flex-col gap-6 min-w-0">
      <section>
        <h2 className="text-sm font-semibold text-[color:var(--text-primary)] mb-3">{t('views.focus.todayTimeline')}</h2>
        <div className="relative rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] overflow-hidden" style={{ height: HOUR_HEIGHT * HOURS_SPAN }}>
          {Array.from({ length: HOURS_SPAN }, (_, index) => (
            <div key={index} className="absolute left-0 right-0 border-t border-[color:color-mix(in_srgb,var(--border-hairline)_80%,transparent)]" style={{ top: index * HOUR_HEIGHT }}>
              <span className="absolute left-3 -top-px translate-y-0.5 text-10 tabular-nums text-[color:var(--text-muted)]">{clockTime((firstHour + index) * 60)}</span>
            </div>
          ))}

          {visibleTasks.map(({ task, minute }) => (
            <div key={task.id} className="absolute left-16 right-4 rounded-lg px-2.5 py-1 text-xs truncate bg-[color:var(--surface-subtle)] text-[color:var(--text-secondary)] border border-[color:var(--border-hairline)]"
              style={{ top: top(minute), height: HOUR_HEIGHT * 0.6 }}>{task.title}</div>
          ))}

          <div data-testid="live-block" className="absolute left-16 right-4 rounded-lg bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_25%,transparent)] border border-[color:color-mix(in_srgb,var(--accent)_40%,transparent)] dark:border-[color:color-mix(in_srgb,var(--accent)_40%,transparent)] px-2.5 py-1 text-xs font-medium text-[color:var(--accent)]"
            style={{ top: top(blockStart), height: Math.max(6, top(nowMinute) - top(blockStart)) }}>
            {session.status === 'paused' ? t('views.focus.paused') : t('views.focus.focusing')}
          </div>

          <div data-testid="now-line" className="absolute left-10 right-0 flex items-center" style={{ top: top(nowMinute) }}>
            <span className="w-2 h-2 -ml-1 rounded-full bg-[color:var(--priority-high)]" />
            <span className="flex-1 h-px bg-[color:var(--priority-high)]" />
          </div>
        </div>
      </section>

      <section className="flex-1 flex flex-col">
        <label htmlFor="focus-live-note" className="text-sm font-semibold text-[color:var(--text-primary)] mb-3">{t('views.focus.note')}</label>
        <textarea id="focus-live-note" value={note} onChange={(event) => onNoteChange(event.target.value)} rows={6} placeholder={t('views.focus.notePlaceholder')}
          className="w-full flex-1 min-h-[140px] resize-none rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] px-4 py-3 text-13 leading-relaxed text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent)]" />
        <p className="mt-2 text-11 text-[color:var(--text-muted)]">{t('views.focus.noteAutoSave')}</p>
      </section>
    </div>
  );
}
