import { useI18n } from '../i18n';
import { useEffect, useState } from 'react';
import type { Habit, Task } from '../types';
import type { FocusSession } from '../types/domain';
import { deleteEntity, describeError, upsertEntity } from '../runtime';
import { focusDisplaySeconds } from '../features/focus/focusClock';
import { useFocusNow, type useFocusSession } from '../features/focus/useFocusSession';
import { logTaskActivity } from '../features/tasks/taskData';
import { loadHabitLinks, saveHabitLink } from '../features/focus/focusLinks';
import { FocusStage } from '../features/focus/FocusStage';
import { FocusOverviewPane } from '../features/focus/FocusOverviewPane';
import { FocusLivePane } from '../features/focus/FocusLivePane';
import { FocusRecordModal } from '../features/focus/FocusRecordModal';
import { ManualLogModal, type ManualLogInput } from '../features/focus/ManualLogModal';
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
  const { active, sessions, busy } = controller;
  const running = active?.status === 'running';
  const now = useFocusNow(running, active?.id);
  const focusMode = active?.mode ?? mode;
  const plannedMinutes = active?.plannedMinutes ?? minutes ?? defaultPomodoroMinutes;
  const seconds = active ? focusDisplaySeconds(active, now) : focusMode === 'pomodoro' ? plannedMinutes * 60 : 0;

  const targetOf = (session: FocusSession): FocusTarget => {
    const habitId = links[session.id];
    return session.taskId ? taskTarget(session.taskId) : habitId ? { kind: 'habit', id: habitId } : null;
  };

  useEffect(() => setPending(taskTarget(initialTaskId)), [initialTaskId]);
  useEffect(() => setLiveNote(active?.note ?? ''), [active?.id]);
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

  async function relink(id: string, target: FocusTarget) {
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
    setLiveNote('');
  }

  async function logManual(input: ManualLogInput) {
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
    }
  }

  const open = sessions.find((session) => session.id === openId);
  async function removeOpen() {
    if (!open) return false;
    try {
      await deleteEntity('focusSession', open.id);
      return true;
    } catch (error) {
      controller.setNotice(describeError(error));
      return false;
    }
  }

  return (
    <div className={`flex-1 h-full min-w-0 overflow-y-auto ${isMobile ? 'px-4 pt-3 pb-24' : 'px-7 py-6'}`}>
      <div className="mx-auto grid min-h-full max-w-6xl grid-cols-1 items-stretch gap-8 lg:h-full lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)] lg:gap-12">
        <FocusStage mode={focusMode} onChangeMode={setMode} seconds={seconds} plannedMinutes={plannedMinutes} onChangeMinutes={setMinutes}
          hasSession={!!active} running={running} busy={busy} notice={controller.notice} toast={controller.toast}
          tasks={tasks} habits={habits} target={active ? targetOf(active) : pending}
          onPickTarget={(target) => { setPending(target); if (active) void relink(active.id, target); }}
          onToggleRun={() => {
            controller.setNotice('');
            if (active) controller.togglePaused();
            else controller.start(mode, plannedMinutes, pending?.kind === 'task' ? pending.id : null);
          }}
          onFinish={() => void finish()} onAddManual={() => setManual(true)} isMobile={isMobile} />

        <div className="min-w-0 lg:min-h-0 lg:overflow-y-auto">
          {active
            ? <FocusLivePane session={active} now={now} tasks={tasks} note={liveNote} onNoteChange={setLiveNote} />
            : <FocusOverviewPane sessions={sessions} tasks={tasks} habits={habits} habitLinks={links} onOpen={(session) => setOpenId(session.id)} />}
        </div>
      </div>

      {open && <FocusRecordModal key={open.id} session={open} target={targetOf(open)} tasks={tasks} habits={habits} busy={busy}
        onClose={() => setOpenId(null)} onSaveNote={(note) => controller.updateNote(open.id, note)}
        onRelink={(target) => void relink(open.id, target)} onDelete={removeOpen} />}
      {manual && <ManualLogModal tasks={tasks} habits={habits} initialTarget={pending} busy={busy} onClose={() => setManual(false)} onSubmit={logManual} />}
    </div>
  );
}
