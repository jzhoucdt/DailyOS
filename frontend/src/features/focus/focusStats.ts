import { formatDate, getLocale, t } from '../../i18n';
import type { FocusSession } from '../../types/domain';
import { currentDate, localDateTime } from '../tasks/taskData';

/** Sessions shorter than this are never shown or counted. */
export const MIN_VISIBLE_SECONDS = 60;

export function isRecorded(session: FocusSession): boolean {
  return session.status === 'completed' && session.actualSeconds >= MIN_VISIBLE_SECONDS;
}

export function sessionEndIso(session: FocusSession): string {
  return session.endedAt ?? session.startedAt;
}

/** Local YYYY-MM-DD the session ended on. */
export function sessionDay(session: FocusSession): string {
  return localDateTime(sessionEndIso(session)).slice(0, 10);
}

/** Start/end as local `HH:MM`. Start is derived from end - duration because `startedAt` moves on resume. */
export function sessionClockRange(session: FocusSession): { start: string; end: string; startMinute: number; endMinute: number } {
  const endMs = Date.parse(sessionEndIso(session));
  const startMs = endMs - session.actualSeconds * 1000;
  const end = localDateTime(new Date(endMs).toISOString()).slice(11);
  const start = localDateTime(new Date(startMs).toISOString()).slice(11);
  const toMinute = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  return { start, end, startMinute: toMinute(start), endMinute: toMinute(end) };
}

/** Display durations in the selected language, with compact English units by default. */
export function formatDuration(totalSeconds: number, spaced = false): string {
  const minutes = Math.max(0, Math.round(totalSeconds / 60));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (getLocale() === 'zh-CN') {
    return hours === 0
      ? t('views.focus.minuteCount', { count: rest })
      : t('views.focus.hourMinutes', { hours, minutes: rest });
  }
  if (hours === 0) return `${rest}m`;
  return spaced ? `${hours}h ${rest}m` : `${hours}h${String(rest).padStart(2, '0')}m`;
}

export function dayLabel(day: string, today = currentDate()): string {
  if (day === today) return t('views.common.today');
  return formatDate(new Date(`${day}T00:00:00`), { month: 'short', day: 'numeric' });
}

export interface FocusOverview {
  todayCount: number;
  todaySeconds: number;
  totalCount: number;
  totalSeconds: number;
}

export function focusOverview(sessions: FocusSession[], today = currentDate()): FocusOverview {
  const recorded = sessions.filter(isRecorded);
  const todays = recorded.filter((session) => sessionDay(session) === today);
  const sum = (list: FocusSession[]) => list.reduce((total, session) => total + session.actualSeconds, 0);
  return { todayCount: todays.length, todaySeconds: sum(todays), totalCount: recorded.length, totalSeconds: sum(recorded) };
}

export interface FocusDayGroup {
  day: string;
  label: string;
  sessions: FocusSession[];
}

/** Recorded sessions grouped by local day, newest day first and newest session first within a day. */
export function groupSessionsByDay(sessions: FocusSession[], today = currentDate()): FocusDayGroup[] {
  const groups = new Map<string, FocusSession[]>();
  for (const session of sessions.filter(isRecorded)) {
    const day = sessionDay(session);
    groups.set(day, [...(groups.get(day) ?? []), session]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, list]) => ({
      day,
      label: dayLabel(day, today),
      sessions: list.sort((a, b) => sessionEndIso(b).localeCompare(sessionEndIso(a))),
    }));
}
