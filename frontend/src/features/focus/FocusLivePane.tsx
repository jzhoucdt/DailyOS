import React from 'react';
import { useI18n } from '../../i18n';
import type { Task, Habit } from '../../types';
import type { FocusSession } from '../../types/domain';
import { currentDate } from '../tasks/taskData';
import { clockTime } from '../calendar/timeline';
import { focusElapsed } from './focusClock';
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
const MIN_BLOCK_HEIGHT = 24;

/** Task start minute today, parsed from the `dueLabel` clock (e.g. `Today · 18:00`). */
function taskMinute(task: Task, today: string): number | null {
  if (task.dueDate !== today || task.completed) return null;
  const match = /(\d{1,2}):(\d{2})/.exec(task.dueLabel);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Session start minute, from startedAt ISO string */
function sessionStartMinute(session: FocusSession): number {
  const date = new Date(Date.parse(session.startedAt));
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

/** Session end minute, from endedAt ISO string */
function sessionEndMinute(session: FocusSession): number {
  const date = new Date(Date.parse(session.endedAt!));
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

export function FocusLivePane({ session, now, tasks, sessions, habits, habitLinks, note, onNoteChange, onOpen }: Props) {
  const { t } = useI18n();
  const date = new Date(now);
  const nowHour = date.getHours();
  const nowMinute = date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;

  const today = currentDate();

  // Today's completed focus sessions >= 60s
  const todayCompleted = sessions.filter(s => {
    if (!isRecorded(s) || s.id === session.id) return false;

    const endMs = Date.parse(s.endedAt!);
    const endDate = new Date(endMs);
    return endDate.toLocaleDateString() === date.toLocaleDateString();
  }).map(s => {
    const habitId = habitLinks[s.id];
    const targetTitle = s.taskId
      ? tasks.find(t => t.id === s.taskId)?.title
      : habitId
        ? habits.find(h => h.id === habitId)?.name
        : null;
    return {
      session: s,
      startMinute: sessionStartMinute(s),
      endMinute: sessionEndMinute(s),
      title: targetTitle ?? t('views.focus.freeFocus')
    };
  });

  // Scheduled tasks
  const scheduledTasks = tasks
    .map((task) => ({ task, minute: taskMinute(task, today) }))
    .filter((item): item is { task: Task; minute: number } => item.minute !== null);

  // Calculate dynamic hour range
  const eventMinutes = [
    ...todayCompleted.map(c => c.startMinute),
    ...todayCompleted.map(c => c.endMinute),
    ...scheduledTasks.map(t => t.minute),
  ];

  const minEventHour = eventMinutes.length > 0 ? Math.floor(Math.min(...eventMinutes) / 60) : nowHour;
  const maxEventHour = eventMinutes.length > 0 ? Math.ceil(Math.max(...eventMinutes) / 60) : nowHour;

  const startHour = Math.max(0, Math.min(minEventHour, nowHour - 2));
  const endHour = Math.min(24, Math.max(maxEventHour, nowHour + 4));
  const hoursSpan = endHour - startHour;

  const viewportHeight = HOUR_HEIGHT * 6; // Fixed 6-hour visible viewport
  const timelineHeight = HOUR_HEIGHT * hoursSpan;

  const top = (minute: number) => (minute / 60 - startHour) * HOUR_HEIGHT;

  // Compute nowY once for both the now-line and live block alignment
  const nowY = top(nowMinute);

  // Fix paused-state drift: anchor block to real start, not nowMinute - elapsedMinutes
  const sessionEndMs = session.status === 'paused'
    ? Date.parse(session.startedAt) + session.actualSeconds * 1000
    : now;
  const sessionStartMs = sessionEndMs - focusElapsed(session, now) * 1000;
  const sessionStartDate = new Date(sessionStartMs);
  const liveSessionStartMinute = sessionStartDate.getHours() * 60 + sessionStartDate.getMinutes() + sessionStartDate.getSeconds() / 60;

  const blockStart = Math.max(startHour * 60, liveSessionStartMinute);
  const blockEnd = session.status === 'paused'
    ? Math.max(startHour * 60, new Date(sessionEndMs).getHours() * 60 + new Date(sessionEndMs).getMinutes() + new Date(sessionEndMs).getSeconds() / 60)
    : nowMinute;

  // Calculate live block position to ensure bottom edge aligns with nowY when running
  let liveBlockTop: number;
  let liveBlockHeight: number;
  if (session.status === 'running') {
    const rawTop = top(blockStart);
    if (nowY - rawTop >= MIN_BLOCK_HEIGHT) {
      liveBlockTop = rawTop;
      liveBlockHeight = nowY - rawTop;
    } else {
      liveBlockHeight = MIN_BLOCK_HEIGHT;
      liveBlockTop = Math.max(0, nowY - MIN_BLOCK_HEIGHT);
    }
  } else {
    // Paused: anchor to real start/end interval
    liveBlockTop = top(blockStart);
    liveBlockHeight = Math.max(MIN_BLOCK_HEIGHT, top(blockEnd) - top(blockStart));
  }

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
                <span className="absolute left-3 -top-px translate-y-0.5 text-10 tabular-nums text-[color:var(--text-muted)]">{clockTime((startHour + index) * 60)}</span>
              </div>
            ))}

            {/* Scheduled tasks (column 1, left-aligned) */}
            {visibleTasks.map(({ task, minute }) => (
              <div key={task.id} className="absolute left-16 w-[calc(50%-18px)] rounded-lg px-2.5 py-1 text-xs truncate bg-[color:var(--surface-subtle)] text-[color:var(--text-secondary)] border border-[color:var(--border-hairline)]"
                style={{ top: top(minute), height: Math.max(MIN_BLOCK_HEIGHT, HOUR_HEIGHT * 0.6) }}>{task.title}</div>
            ))}

            {/* Completed focus sessions (column 2, right-aligned) */}
            {todayCompleted.map(({ session: s, startMinute, endMinute, title }) => (
              <div key={s.id}
                className="absolute right-4 w-[calc(50%-18px)] rounded-lg px-2.5 py-1 text-xs overflow-hidden bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_18%,transparent)] text-[color:var(--accent)] border border-[color:color-mix(in_srgb,var(--accent)_25%,transparent)] cursor-pointer hover:opacity-80 transition-opacity flex items-center justify-between gap-1"
                style={{
                  top: top(startMinute),
                  minHeight: MIN_BLOCK_HEIGHT,
                  height: Math.max(MIN_BLOCK_HEIGHT, top(endMinute) - top(startMinute))
                }}
                onClick={() => onOpen(s)}
                title={`${title} · ${formatDuration(s.actualSeconds)}`}>
                <span className="truncate">{title}</span>
                <span className="text-[0.65rem] opacity-75 shrink-0">{formatDuration(s.actualSeconds)}</span>
              </div>
            ))}

            {/* Active/paused focus block (column 2, overlaying completed if any) */}
            <div data-testid="live-block"
              className="absolute right-4 w-[calc(50%-18px)] rounded-lg px-2.5 py-1 text-xs font-medium overflow-hidden flex items-center justify-between gap-1 bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_25%,transparent)] border border-[color:color-mix(in_srgb,var(--accent)_40%,transparent)] dark:border-[color:color-mix(in_srgb,var(--accent)_40%,transparent)] text-[color:var(--accent)]"
              style={{
                top: liveBlockTop,
                minHeight: MIN_BLOCK_HEIGHT,
                height: liveBlockHeight
              }}>
              <span className="truncate">{session.status === 'paused' ? t('views.focus.paused') : t('views.focus.focusing')}</span>
            </div>

            <div data-testid="now-line" className="absolute left-10 right-0 flex items-center -translate-y-1/2 pointer-events-none" style={{ top: nowY }}>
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
