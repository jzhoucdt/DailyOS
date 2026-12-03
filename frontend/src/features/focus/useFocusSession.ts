import { t } from '../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { haptics } from '../../lib/haptics';
import { deleteEntity, describeError, upsertEntity, useEntities } from '../../runtime';
import type { FocusSession } from '../../types/domain';
import { focusElapsed, focusEndAt } from './focusClock';

const MIN_RECORDED_SECONDS = 60;

export function useFocusSession() {
  const sessions = useEntities('focusSession');
  const active = sessions.filter(({ status }) => status === 'running' || status === 'paused')
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  const [summary, setSummary] = useState<{ id: string; note: string } | null>(null);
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

  const finish = useCallback(async (session: FocusSession, status: 'completed' | 'abandoned' = 'completed', note = session.note) => {
    const now = Date.now();
    const elapsed = focusElapsed(session, now);
    const actualSeconds = session.plannedMinutes === null ? elapsed : Math.min(elapsed, session.plannedMinutes * 60);
    if (actualSeconds < MIN_RECORDED_SECONDS) return discard(session.id);
    return mutate(session.id, { status, actualSeconds, endedAt: new Date(now).toISOString(), note }, () => {
      if (status === 'completed') setSummary({ id: session.id, note: note ?? '' });
    });
  }, [mutate, discard]);

  useEffect(() => {
    if (!active || busy || autoFinished.current === active.id) return;
    const endAt = focusEndAt(active);
    if (endAt === null || !Number.isFinite(endAt)) return;
    let timeout: number;
    const check = () => {
      window.clearTimeout(timeout);
      const remaining = endAt - Date.now();
      if (remaining > 0) timeout = window.setTimeout(check, Math.min(remaining, 120_000));
      else if (!locked.current && autoFinished.current !== active.id) {
        autoFinished.current = active.id;
        void finish(active);
      }
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => { window.clearTimeout(timeout); document.removeEventListener('visibilitychange', check); };
  }, [active, busy, finish]);

  function start(mode: FocusSession['mode'], minutes: number, taskId: string | null) {
    if (active || locked.current) return;
    if (mode === 'pomodoro' && (!Number.isInteger(minutes) || minutes < 1 || minutes > 120)) {
      setNotice(t('views.focus.invalidDuration'));
      return;
    }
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

  function saveNote() {
    if (summary?.note.trim()) void mutate(summary.id, { note: summary.note.trim() }, () => setSummary(null));
  }

  async function updateNote(id: string, note: string) {
    return mutate(id, { note });
  }

  function linkTask(taskId: string | null) {
    if (active) void mutate(active.id, { taskId });
  }

  return { active, sessions, busy, notice, toast, setNotice, summary, setSummary, start, togglePaused, finish, saveNote, updateNote, linkTask };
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
