import React from 'react';
import { useI18n } from '../../i18n';
import type { Task, Habit } from '../../types';
import type { FocusSession } from '../../types/domain';
import { localDateTime } from '../tasks/taskData';
import { clockTime } from '../calendar/timeline';
import { formatDuration, isRecorded } from './focusStats';

interface Props {
  session: FocusSession;
  now: number;
  tasks: Task[];
  sessions: FocusSession[];
  habits: Habit[];
  habitLinks: Record<string, string>;
  note: string;
  onNoteChange: (note: string) => void;
  onOpen: (session: FocusSession) => void;
}

const HOUR_HEIGHT = 52;
const PIXELS_PER_MINUTE = HOUR_HEIGHT / 60;
const SCHEDULE_HEIGHT = 18;

/** Task start minute today, parsed from the `dueLabel` clock (e.g. `Today · 18:00`). */
function taskMinute(task: Task, today: string): number | null {
  if (task.dueDate !== today || task.completed) return null;
  const match = /(\d{1,2}):(\d{2})/.exec(task.dueLabel);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function minuteOfDay(date: Date): number {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60 + date.getMilliseconds() / 60_000;
}

function localDayStamp(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function timelineMinute(date: Date, dayStamp: number): number {
  return minuteOfDay(date) + (localDayStamp(date) - dayStamp) / 60_000;
}

export function FocusLivePane({ session, now, tasks, sessions, habits, habitLinks, note, onNoteChange, onOpen }: Props) {
  const { t } = useI18n();
  const date = new Date(now);
  const nowHour = date.getHours();
  const nowMinute = minuteOfDay(date);
  const dayStamp = localDayStamp(date);
  const today = localDateTime(date.toISOString()).slice(0, 10);

  const paused = session.status === 'paused';
  const pomodoro = session.mode === 'pomodoro';
  const startedAt = new Date(session.startedAt);
  const elapsedMinutes = session.actualSeconds / 60 + (paused ? 0 : Math.max(0, now - startedAt.getTime()) / 60_000);
  const plannedMinutes = pomodoro ? session.plannedMinutes ?? 0 : 0;
  // Resume resets startedAt and retains banked focus time in actualSeconds.
  const liveStartMinute = paused ? timelineMinute(startedAt, dayStamp) : nowMinute - elapsedMinutes;
  const liveEndMinute = liveStartMinute + (pomodoro ? plannedMinutes : elapsedMinutes);

  // Today's completed focus sessions >= 60s
  const todayCompleted = sessions.filter(s => {
    if (!isRecorded(s) || s.id === session.id) return false;

    return localDayStamp(new Date(s.endedAt!)) === dayStamp;
  }).map(s => {
    const habitId = habitLinks[s.id];
    const targetTitle = s.taskId
      ? tasks.find(t => t.id === s.taskId)?.title
      : habitId
        ? habits.find(h => h.id === habitId)?.name
        : null;
    return {
      session: s,
      startMinute: Math.max(0, timelineMinute(new Date(s.startedAt), dayStamp)),
      endMinute: minuteOfDay(new Date(s.endedAt!)),
      title: targetTitle ?? t('views.focus.freeFocus')
    };
  });

  // Scheduled tasks
  const scheduledTasks = tasks
    .map((task) => ({ task, minute: taskMinute(task, today) }))
    .filter((item): item is { task: Task; minute: number } => item.minute !== null);

  // Calculate dynamic hour range
  const eventMinutes = [
    liveStartMinute,
    liveEndMinute,
    ...todayCompleted.map(c => c.startMinute),
    ...todayCompleted.map(c => c.endMinute),
    ...scheduledTasks.map(t => t.minute),
  ];

  const startHour = Math.min(Math.floor(Math.min(...eventMinutes) / 60), Math.max(0, nowHour - 2));
  const endHour = Math.max(Math.ceil(Math.max(...eventMinutes) / 60), Math.min(24, nowHour + 4));
  const hoursSpan = endHour - startHour;

  const viewportHeight = HOUR_HEIGHT * 6; // Fixed 6-hour visible viewport
  const timelineHeight = HOUR_HEIGHT * hoursSpan;

  const top = (minute: number) => (minute - startHour * 60) * PIXELS_PER_MINUTE;

  // Compute nowY once for both the now-line and live block alignment
  const nowY = top(nowMinute);

  const rawTop = top(liveStartMinute);
  const elapsedPx = paused ? elapsedMinutes * PIXELS_PER_MINUTE : Math.max(0, nowY - rawTop);
  const liveBlockHeight = Math.max(2, pomodoro ? plannedMinutes * PIXELS_PER_MINUTE : elapsedPx);
  const liveBlockTop = !pomodoro && !paused && elapsedPx < 2 ? Math.max(0, nowY - 2) : rawTop;
  const elapsedHeight = Math.min(liveBlockHeight, elapsedPx);
  const remainingHeight = liveBlockHeight - elapsedHeight;
  const thinLiveBlock = liveBlockHeight < 8;
  const stopwatchFill = thinLiveBlock
    ? 'bg-[color:var(--accent)]'
    : 'bg-[color:color-mix(in_srgb,var(--accent)_25%,var(--surface))]';

  // Filter visible tasks and sessions based on the dynamic hour range
  const visibleTasks = scheduledTasks.filter(({ minute }) => minute >= startHour * 60 && minute < endHour * 60);

  // Auto-scroll to show now line, with 2 hours margin above (only on initial mount)
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const hasInitialScrolledRef = React.useRef(false);
  React.useEffect(() => {
    if (!hasInitialScrolledRef.current && scrollContainerRef.current) {
      const scrollTarget = Math.max(0, nowY - HOUR_HEIGHT * 2);
      scrollContainerRef.current.scrollTop = scrollTarget;
      hasInitialScrolledRef.current = true;
    }
  }, []);

  return (
    <div className="flex flex-col gap-6 min-w-0">
      <section>
        <h2 className="text-sm font-semibold text-[color:var(--text-primary)] mb-3">{t('views.focus.todayTimeline')}</h2>
        <div
          ref={scrollContainerRef}
          data-testid="timeline-scroll"
          className="relative rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] overflow-y-auto"
          style={{ height: viewportHeight }}>
          <div style={{ height: timelineHeight, position: 'relative' }}>
            {Array.from({ length: hoursSpan }, (_, index) => (
              <div key={index} className="absolute left-0 right-0 border-t border-[color:color-mix(in_srgb,var(--border-hairline)_80%,transparent)]" style={{ top: index * HOUR_HEIGHT }}>
                <span className="absolute left-3 -top-px translate-y-0.5 text-10 tabular-nums text-[color:var(--text-muted)]">{clockTime(((startHour + index) % 24 + 24) % 24 * 60)}</span>
              </div>
            ))}

            {/* Scheduled tasks (column 1, left-aligned) */}
            {visibleTasks.map(({ task, minute }) => (
              <div key={task.id} className="absolute left-16 w-[calc(50%-18px)] rounded-[4px] px-2 text-xs leading-4 truncate bg-[color:var(--surface-subtle)] text-[color:var(--text-secondary)] border border-[color:var(--border-hairline)]"
                style={{ top: top(minute), height: SCHEDULE_HEIGHT }}>{task.title}</div>
            ))}

            {/* Completed focus sessions (column 2, right-aligned) */}
            {todayCompleted.map(({ session: s, startMinute, endMinute, title }) => {
              const height = Math.max(2, (endMinute - startMinute) * PIXELS_PER_MINUTE);
              const duration = formatDuration(s.actualSeconds);
              const label = `${title} · ${duration}`;
              return (
                <button key={s.id} type="button"
                  className="absolute right-4 w-[calc(50%-18px)] rounded-[4px] px-2 text-xs leading-4 overflow-hidden bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_18%,transparent)] text-[color:var(--accent)] ring-1 ring-inset ring-[color:color-mix(in_srgb,var(--accent)_25%,transparent)] cursor-pointer hover:opacity-80 transition-opacity flex items-center justify-between gap-1"
                  style={{ top: top(startMinute), height }}
                  onClick={() => onOpen(s)} aria-label={label} title={label}>
                  {height >= 16 && <>
                    <span className="truncate">{title}</span>
                    <span className="text-[0.65rem] opacity-75 shrink-0">{duration}</span>
                  </>}
                </button>
              );
            })}

            {/* Active/paused focus block (column 2, overlaying completed if any) */}
            <div data-testid="live-block"
              className={`absolute right-4 z-10 w-[calc(50%-18px)] px-2 text-xs leading-4 font-medium overflow-hidden flex items-center text-[color:var(--accent)] ${thinLiveBlock ? 'rounded-[2px]' : 'rounded-[4px]'} ${pomodoro ? '' : stopwatchFill}`}
              style={{ top: liveBlockTop, height: liveBlockHeight }}>
              {pomodoro && <>
                <span aria-hidden="true" data-testid="live-elapsed" className="absolute inset-x-0 top-0 bg-[color:color-mix(in_srgb,var(--accent)_28%,var(--surface))]" style={{ height: elapsedHeight }} />
                <span aria-hidden="true" data-testid="live-remaining" hidden={remainingHeight === 0} className="absolute inset-x-0 rounded-b-[inherit] border border-dashed border-[color:color-mix(in_srgb,var(--accent)_38%,transparent)] bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)]" style={{ top: elapsedHeight, height: remainingHeight }} />
              </>}
              {liveBlockHeight >= 18 && <span className="relative truncate">{paused ? t('views.focus.paused') : t('views.focus.focusing')}</span>}
            </div>

            <div data-testid="now-line" className="absolute left-10 right-0 z-20 flex items-center -translate-y-1/2 pointer-events-none" style={{ top: nowY }}>
              <span className="w-2 h-2 -ml-1 rounded-full bg-[color:var(--priority-high)]" />
              <span className="flex-1 h-px bg-[color:var(--priority-high)]" />
            </div>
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
