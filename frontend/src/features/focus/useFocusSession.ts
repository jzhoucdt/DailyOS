import { t } from '../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { haptics } from '../../lib/haptics';
import { deleteEntity, describeError, upsertEntity, useEntities } from '../../runtime';
import type { FocusSession } from '../../types/domain';
import { focusElapsed, focusEndAt } from './focusClock';
import { formatDuration } from './focusStats';
import { playBreakEndChime, playCompletionChime } from './focusAudio';
import { requestNotificationPermission, showBreakEndNotification, showFocusCompleteNotification } from './focusNotifications';
import { readLiveNoteDraft, clearLiveNoteDraft } from './liveNoteDraft';
import { logTaskActivity } from '../tasks/taskData';

const MIN_RECORDED_SECONDS = 60;

export type BreakState = {
  active: true;
  startedAt: number;
  plannedMinutes: number;
  paused: boolean;
  pausedAt: number | null;
  totalPausedMs: number;
} | { active: false };

export function useFocusSession() {
  const sessions = useEntities('focusSession');
  const active = sessions.filter(({ status }) => status === 'running' || status === 'paused')
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  const [completionState, setCompletionState] = useState<{ sessionId: string; title: string; duration: string } | null>(null);
  const [breakState, setBreakState] = useState<BreakState>({ active: false });
  const locked = useRef(false);
  const autoFinished = useRef<string | null>(null);

  const mutate = useCallback(async (id: string, patch: Partial<FocusSession>, after?: () => void) => {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    try {
      await upsertEntity('focusSession', id, patch);
      after?.();
      return true;
    } catch (error) { setNotice(describeError(error)); return false; }
    finally { locked.current = false; setBusy(false); }
  }, []);

  const discard = useCallback(async (id: string) => {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    try {
      await deleteEntity('focusSession', id);
      setToast(t('views.focus.shortSession'));
      window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(''), 3000);
      return true;
    } catch (error) { setNotice(describeError(error)); return false; }
    finally { locked.current = false; setBusy(false); }
  }, []);

  const finish = useCallback(async (session: FocusSession, status: 'completed' | 'abandoned' = 'completed', note = session.note, endTimestamp?: number) => {
    const now = endTimestamp ?? Date.now();
    const elapsed = focusElapsed(session, now);
    const actualSeconds = session.plannedMinutes === null ? elapsed : Math.min(elapsed, session.plannedMinutes * 60);
    if (actualSeconds < MIN_RECORDED_SECONDS) return discard(session.id);
    return mutate(session.id, { status, actualSeconds, endedAt: new Date(now).toISOString(), note }, () => {
      if (status === 'completed' && session.mode === 'pomodoro') {
        setCompletionState({
          sessionId: session.id,
          title: session.taskId ? t('views.focus.linkedTask') : t('views.focus.freeFocus'),
          duration: formatDuration(actualSeconds),
        });
      } else if (status === 'completed' && session.mode === 'stopwatch') {
        // Show toast for stopwatch completion
        setToast(t('views.focus.sessionComplete'));
        window.clearTimeout(toastTimer.current);
        toastTimer.current = window.setTimeout(() => setToast(''), 3000);
      }
    });
  }, [mutate, discard]);

  useEffect(() => {
    if (!active || busy) return;
    const endAt = focusEndAt(active);
    if (endAt === null || !Number.isFinite(endAt)) return;
    let timeout: number;
    const check = () => {
      window.clearTimeout(timeout);
      const remaining = endAt - Date.now();
      if (remaining > 0) {
        timeout = window.setTimeout(check, Math.min(remaining, 120_000));
      } else if (!locked.current && autoFinished.current !== active.id) {
        autoFinished.current = active.id;
        // Read live note draft for auto-finish
        const draftNote = readLiveNoteDraft(active.id);
        const trimmedNote = draftNote?.trim() || '';
        const finalNote = trimmedNote || active.note;

        void finish(active, 'completed', finalNote, endAt).then(async (success) => {
          if (success) {
            // Sync note to task if taskId exists
            if (active.taskId && trimmedNote) {
              try {
                await logTaskActivity(active.userId, active.taskId, trimmedNote);
              } catch {
                setNotice(t('views.focus.noteTaskSyncFailed'));
              }
            }
            // Clear draft after successful finish
            clearLiveNoteDraft(active.id);

            playCompletionChime();
            showFocusCompleteNotification(
              active.taskId ? t('views.focus.linkedTask') : t('views.focus.freeFocus'),
              formatDuration(active.plannedMinutes! * 60)
            );
            haptics.fire('success');
          } else {
            // Reset guard on failure so retry can happen
            autoFinished.current = null;
          }
        });
      }
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => { window.clearTimeout(timeout); document.removeEventListener('visibilitychange', check); };
  }, [active, busy, finish]);

  // Break countdown effect
  useEffect(() => {
    if (!breakState.active || breakState.paused) return;
    const endAt = breakState.startedAt + breakState.plannedMinutes * 60 * 1000 + breakState.totalPausedMs;
    let timeout: number;
    const check = () => {
      window.clearTimeout(timeout);
      const remaining = endAt - Date.now();
      if (remaining > 0) {
        timeout = window.setTimeout(check, Math.min(remaining, 120_000));
      } else {
        playBreakEndChime();
        showBreakEndNotification();
        haptics.fire('success');
        setBreakState({ active: false });
      }
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => { window.clearTimeout(timeout); document.removeEventListener('visibilitychange', check); };
  }, [breakState]);

  async function start(mode: FocusSession['mode'], minutes: number, taskId: string | null) {
    if (active || locked.current) return;
    if (mode === 'pomodoro' && (!Number.isInteger(minutes) || minutes < 1 || minutes > 180)) {
      setNotice(t('views.focus.invalidDuration'));
      return;
    }

    // Optionally request notification permission on first explicit start
    await requestNotificationPermission();

    haptics.fire('lift');
    void mutate(crypto.randomUUID(), {
      taskId, mode, status: 'running', plannedMinutes: mode === 'pomodoro' ? minutes : null,
      actualSeconds: 0, note: null, startedAt: new Date().toISOString(), endedAt: null,
    });
  }

  function togglePaused() {
    if (!active) return;
    const now = Date.now();
    void mutate(active.id, active.status === 'running'
      ? { status: 'paused', actualSeconds: focusElapsed(active, now) }
      : { status: 'running', startedAt: new Date(now).toISOString() });
  }

  async function updateNote(id: string, note: string) {
    return mutate(id, { note });
  }

  function linkTask(taskId: string | null) {
    if (active) void mutate(active.id, { taskId });
  }

  function dismissCompletion() {
    setCompletionState(null);
  }

  function startBreak(minutes: number) {
    setBreakState({
      active: true,
      startedAt: Date.now(),
      plannedMinutes: minutes,
      paused: false,
      pausedAt: null,
      totalPausedMs: 0
    });
  }

  function toggleBreakPaused() {
    if (!breakState.active) return;
    if (breakState.paused && breakState.pausedAt !== null) {
      setBreakState({
        ...breakState,
        paused: false,
        pausedAt: null,
        totalPausedMs: breakState.totalPausedMs + (Date.now() - breakState.pausedAt)
      });
    } else {
      setBreakState({
        ...breakState,
        paused: true,
        pausedAt: Date.now()
      });
    }
  }

  function skipBreak() {
    setBreakState({ active: false });
  }

  async function abandon() {
    if (!active) return false;
    // Clear autoFinish guard when user explicitly abandons
    autoFinished.current = null;
    return finish(active, 'abandoned');
  }

  return {
    active,
    sessions,
    busy,
    notice,
    toast,
    setNotice,
    completionState,
    dismissCompletion,
    breakState,
    startBreak,
    toggleBreakPaused,
    skipBreak,
    start,
    togglePaused,
    finish,
    updateNote,
    linkTask,
    abandon
  };
}

export function useFocusNow(running: boolean, sessionId?: string): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const update = () => setNow(Date.now());
    update();
    const interval = window.setInterval(update, 250);
    document.addEventListener('visibilitychange', update);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', update); };
  }, [running, sessionId]);
  return now;
}
