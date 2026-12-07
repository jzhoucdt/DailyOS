import { useI18n } from '../i18n';
import { useEffect, useState, useRef } from 'react';
import type { Habit, Task } from '../types';
import type { FocusSession } from '../types/domain';
import { deleteEntity, describeError, upsertEntity } from '../runtime';
import { focusDisplaySeconds } from '../features/focus/focusClock';
import { useFocusNow, type useFocusSession } from '../features/focus/useFocusSession';
import { logTaskActivity } from '../features/tasks/taskData';
import { loadHabitLinks, saveHabitLink } from '../features/focus/focusLinks';
import { readLiveNoteDraft, writeLiveNoteDraft, clearLiveNoteDraft } from '../features/focus/liveNoteDraft';
import { FocusStage } from '../features/focus/FocusStage';
import { FocusOverviewPane } from '../features/focus/FocusOverviewPane';
import { FocusLivePane } from '../features/focus/FocusLivePane';
import { FocusRecordModal } from '../features/focus/FocusRecordModal';
import { ManualLogModal, type ManualLogInput } from '../features/focus/ManualLogModal';
import { FocusCompletionModal } from '../features/focus/FocusCompletionModal';
import { FocusBreakView } from '../features/focus/FocusBreakView';
import type { FocusTarget } from '../features/focus/FocusTargetPicker';

interface ProductionFocusViewProps {
  controller: ReturnType<typeof useFocusSession>;
  tasks: Task[];
  habits: Habit[];
  initialTaskId?: string | null;
  defaultPomodoroMinutes?: number;
  isMobile?: boolean;
}

const taskTarget = (id?: string | null): FocusTarget => (id ? { kind: 'task', id } : null);

export function ProductionFocusView({ controller, tasks, habits, initialTaskId, defaultPomodoroMinutes = 25, isMobile }: ProductionFocusViewProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'pomodoro' | 'stopwatch'>('pomodoro');
  const [minutes, setMinutes] = useState<number>();
  const [pending, setPending] = useState<FocusTarget>(taskTarget(initialTaskId));
  const [links, setLinks] = useState(loadHabitLinks);
  const [liveNote, setLiveNote] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const actionLocked = useRef(false);
  const [actionBusy, setActionBusy] = useState(false);
  const { active, sessions, busy, breakState, completionState } = controller;
  const isBusy = busy || actionBusy;
  const running = active?.status === 'running';
  const now = useFocusNow(running || breakState.active, active?.id);
  const focusMode = active?.mode ?? mode;
  const plannedMinutes = active?.plannedMinutes ?? minutes ?? defaultPomodoroMinutes;
  const seconds = active ? focusDisplaySeconds(active, now) : focusMode === 'pomodoro' ? plannedMinutes * 60 : 0;

  const targetOf = (session: FocusSession): FocusTarget => {
    const habitId = links[session.id];
    return session.taskId ? taskTarget(session.taskId) : habitId ? { kind: 'habit', id: habitId } : null;
  };

  useEffect(() => setPending(taskTarget(initialTaskId)), [initialTaskId]);

  // Restore live note from localStorage when session starts/changes
  useEffect(() => {
    if (!active) {
      setLiveNote('');
      return;
    }
    const saved = readLiveNoteDraft(active.id);
    setLiveNote(saved ?? active.note ?? '');
  }, [active?.id]);

  // Persist live note to localStorage
  useEffect(() => {
    if (!active) return;
    writeLiveNoteDraft(active.id, liveNote);
  }, [active?.id, liveNote]);

  useEffect(() => {
    if (active && !active.taskId && pending?.kind === 'habit' && !links[active.id]) setLinks(saveHabitLink(active.id, pending.id));
  }, [active?.id]);

  async function addNoteToTask(session: FocusSession, note: string) {
    if (!session.taskId) return;
    try {
      await logTaskActivity(session.userId, session.taskId, note);
    } catch {
      controller.setNotice(t('views.focus.noteTaskSyncFailed'));
    }
  }

  async function relink(id: string, target: FocusTarget, busyGuard: boolean) {
    if (busyGuard) return;
    setLinks(saveHabitLink(id, target?.kind === 'habit' ? target.id : null));
    try {
      await upsertEntity('focusSession', id, { taskId: target?.kind === 'task' ? target.id : null });
    } catch (error) {
      controller.setNotice(describeError(error));
    }
  }

  async function finish() {
    if (!active) return;
    const note = liveNote.trim() || undefined;
    if (!await controller.finish(active, 'completed', note ?? active.note)) return;
    if (note) await addNoteToTask(active, note);
    clearLiveNoteDraft(active.id);
    setLiveNote('');
  }

  async function abandon() {
    if (!active) return;
    if (!await controller.abandon()) return;
    clearLiveNoteDraft(active.id);
    setLiveNote('');
  }

  async function logManual(input: ManualLogInput) {
    if (isBusy || actionLocked.current) return false;
    actionLocked.current = true;
    setActionBusy(true);
    const id = crypto.randomUUID();
    try {
      await upsertEntity('focusSession', id, {
        taskId: input.target?.kind === 'task' ? input.target.id : null, mode: 'stopwatch', status: 'completed', plannedMinutes: null,
        actualSeconds: input.actualSeconds, note: input.note || null, startedAt: input.startedAt, endedAt: input.endedAt,
      });
      if (input.target?.kind === 'habit') setLinks(saveHabitLink(id, input.target.id));
      return true;
    } catch (error) {
      controller.setNotice(describeError(error));
      return false;
    } finally {
      actionLocked.current = false;
      setActionBusy(false);
    }
  }

  const open = sessions.find((session) => session.id === openId);
  async function removeOpen() {
    if (!open || isBusy || actionLocked.current) return false;
    actionLocked.current = true;
    setActionBusy(true);
    try {
      await deleteEntity('focusSession', open.id);
      return true;
    } catch (error) {
      controller.setNotice(describeError(error));
      return false;
    } finally {
      actionLocked.current = false;
      setActionBusy(false);
    }
  }

  // Resolve real task/habit title for completion modal
  const resolvedCompletionTitle = completionState ? (() => {
    const session = sessions.find(s => s.id === completionState.sessionId);
    if (!session) return completionState.title;

    if (session.taskId) {
      const task = tasks.find(t => t.id === session.taskId);
      return task?.title ?? completionState.title;
    }

    const habitId = links[session.id];
    if (habitId) {
      const habit = habits.find(h => h.id === habitId);
      return habit?.name ?? completionState.title;
    }

    return t('views.focus.freeFocus');
  })() : null;

  // Show break view if break is active
  if (breakState.active) {
    return (
      <div className={`flex-1 h-full min-w-0 overflow-y-auto ${isMobile ? 'px-4 pt-3 pb-24' : 'px-7 py-6'}`}>
        <div className="mx-auto max-w-2xl h-full">
          <FocusBreakView
            startedAt={breakState.startedAt}
            plannedMinutes={breakState.plannedMinutes}
            paused={breakState.paused}
            pausedAt={breakState.pausedAt}
            totalPausedMs={breakState.totalPausedMs}
            onTogglePause={controller.toggleBreakPaused}
            onSkip={controller.skipBreak}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={`flex-1 h-full min-w-0 overflow-y-auto ${isMobile ? 'px-4 pt-3 pb-24' : 'px-7 py-6'}`}>
      <div className="mx-auto grid min-h-full max-w-6xl grid-cols-1 items-stretch gap-8 lg:h-full lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)] lg:gap-12">
        <FocusStage mode={focusMode} onChangeMode={setMode} seconds={seconds} plannedMinutes={plannedMinutes} onChangeMinutes={setMinutes}
          hasSession={!!active} running={running} busy={isBusy} notice={controller.notice} toast={controller.toast}
          tasks={tasks} habits={habits} target={active ? targetOf(active) : pending}
          onPickTarget={(target) => { setPending(target); if (active) void relink(active.id, target, isBusy); }}
          onToggleRun={() => {
            controller.setNotice('');
            if (active) controller.togglePaused();
            else controller.start(mode, plannedMinutes, pending?.kind === 'task' ? pending.id : null);
          }}
          onFinish={() => void finish()}
          onAbandon={() => void abandon()}
          onAddManual={() => setManual(true)} isMobile={isMobile} />

        <div className="min-w-0 lg:min-h-0 lg:overflow-y-auto">
          {active
            ? <FocusLivePane session={active} now={now} tasks={tasks} sessions={sessions} habits={habits} habitLinks={links} note={liveNote} onNoteChange={setLiveNote} onOpen={(session) => setOpenId(session.id)} />
            : <FocusOverviewPane sessions={sessions} tasks={tasks} habits={habits} habitLinks={links} onOpen={(session) => setOpenId(session.id)} />}
        </div>
      </div>

      {open && <FocusRecordModal key={open.id} session={open} target={targetOf(open)} tasks={tasks} habits={habits} busy={isBusy}
        onClose={() => setOpenId(null)} onSaveNote={(note) => controller.updateNote(open.id, note)}
        onRelink={(target) => void relink(open.id, target, isBusy)} onDelete={removeOpen} />}
      {manual && <ManualLogModal tasks={tasks} habits={habits} initialTarget={pending} busy={isBusy} onClose={() => setManual(false)} onSubmit={logManual} />}
      {completionState && resolvedCompletionTitle && (
        <FocusCompletionModal
          title={resolvedCompletionTitle}
          duration={completionState.duration}
          onStartBreak={(minutes) => {
            controller.dismissCompletion();
            controller.startBreak(minutes);
          }}
          onSkipBreak={controller.dismissCompletion}
        />
      )}
    </div>
  );
}
