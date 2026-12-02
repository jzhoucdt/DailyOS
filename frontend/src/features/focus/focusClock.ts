import type { FocusSession } from '../../types/domain';

export type FocusClockSession = Pick<FocusSession, 'startedAt' | 'actualSeconds' | 'plannedMinutes' | 'mode' | 'status'>;

export function focusEndAt(session: FocusClockSession): number | null {
  if (session.mode !== 'pomodoro' || session.status !== 'running' || session.plannedMinutes === null) return null;
  return Date.parse(session.startedAt) + Math.max(0, session.plannedMinutes * 60 - session.actualSeconds) * 1000;
}

export function focusElapsed(session: FocusClockSession, now: number): number {
  if (session.status !== 'running') return session.actualSeconds;
  return session.actualSeconds + Math.max(0, Math.floor((now - Date.parse(session.startedAt)) / 1000));
}

export function focusDisplaySeconds(session: FocusClockSession, now: number): number {
  if (session.mode === 'stopwatch') return focusElapsed(session, now);
  const endAt = focusEndAt(session);
  return Math.max(0, endAt === null
    ? (session.plannedMinutes ?? 0) * 60 - session.actualSeconds
    : Math.ceil((endAt - now) / 1000));
}

export function displayTime(total: number): string {
  const seconds = Math.max(0, Math.floor(total));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
