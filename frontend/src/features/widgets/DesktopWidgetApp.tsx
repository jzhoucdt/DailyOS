import { formatDate, useI18n } from '../../i18n';
import { Check, Circle, LockKeyhole, Pin, PinOff, Plus } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { upsertEntity, useEntities, useUserId } from '../../runtime';
import { currentDate, nextSortOrder, taskDay, taskDraft, toggleCompletion } from '../tasks/taskData';
import type { Task } from '../../types/domain';
import { getDesktopWidget, getWidgetPinned, isTauri, onDesktopWidgetOpacity, onDesktopWidgetUpdate, sendNativeToast, setWidgetOpacity, setWidgetPinned, showMainWindow } from '../../native/tauriBridge';

const UI_SCALE = 1.1;

type FocusStatus = 'running' | 'paused' | 'idle';

function parseFocusStatus(value: string): FocusStatus | null {
  // Older desktop windows sent a display label instead of a status.
  switch (value) {
    case 'running':
    case '专注中':
    case 'Focusing': return 'running';
    case 'paused':
    case '专注已暂停':
    case 'Focus paused': return 'paused';
    case 'idle':
    case '暂无专注':
    case 'No active focus session': return 'idle';
    default: return null;
  }
}

export default function DesktopWidgetApp() {
  const { t } = useI18n();
  const userId = useUserId();
  const tasks = useEntities('task');
  const focus = useEntities('focusSession').find((session) => session.status === 'running' || session.status === 'paused');
  const [focusStatus, setFocusStatus] = useState<FocusStatus | null>(null);
  const displayedFocusStatus = focusStatus ?? focus?.status;
  const [title, setTitle] = useState('');
  const [opacity, setOpacity] = useState(0.86);
  const [pinned, setPinned] = useState(false);
  const [error, setError] = useState('');
  const [today, setToday] = useState(currentDate);

  useEffect(() => {
    const timer = setInterval(() => setToday(currentDate()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    void getWidgetPinned().then((value) => { if (typeof value === 'boolean') setPinned(value); }).catch(() => undefined);
    const refreshOpacity = () => void getDesktopWidget().then((value) => { if (value) setOpacity(value.opacity); })
      .catch(() => undefined);
    refreshOpacity();
    const unlisten = onDesktopWidgetUpdate((status) => {
      setFocusStatus(parseFocusStatus(status));
      setToday(currentDate());
      refreshOpacity();
    }).catch(() => () => undefined);
    const unlistenOpacity = onDesktopWidgetOpacity(setOpacity).catch(() => () => undefined);
    return () => { void Promise.all([unlisten, unlistenOpacity]).then((stops) => stops.forEach((stop) => stop())); };
  }, []);

  const todayTasks = useMemo(() => tasks
    .filter((task) => taskDay(task) === today && task.status !== 'abandoned')
    .sort((a, b) => (a.status === 'completed' ? 1 : 0) - (b.status === 'completed' ? 1 : 0)
      || a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt)), [tasks, today]);

  const changeOpacity = (value: number) => {
    setOpacity(value);
    void setWidgetOpacity(value).catch(() => setError(t('views.widget.opacityFailed')));
  };

  const togglePin = async () => {
    try {
      await setWidgetPinned(!pinned);
      setPinned(!pinned);
    } catch {
      setError(t('views.widget.pinFailed'));
    }
  };

  const quickAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const taskTitle = title.trim();
    if (!userId || !taskTitle) return;
    try {
      const taskId = crypto.randomUUID();
      await upsertEntity('task', taskId, taskDraft(userId, taskTitle, null, 0, today, [], nextSortOrder(tasks)));
      setTitle('');
      setError('');
    } catch {
      setError(t('views.widget.addFailed'));
    }
  };

  const checkOff = async (task: Task) => {
    try {
      await toggleCompletion(task);
      if (task.status !== 'completed') void sendNativeToast('DailyOS', t('views.widget.completedTask', { title: task.title }));
      setError('');
    } catch {
      setError(t('views.widget.updateFailed'));
    }
  };

  const openMain = () => {
    void showMainWindow().catch(() => undefined);
  };

  return (
    <main className="desktop-widget-shell min-h-screen p-3 text-[#36352f]">
      <section className="desktop-widget-panel flex h-[calc(100dvh-1.5rem)] min-h-[22rem] flex-col overflow-hidden rounded-[calc(26*var(--u))] border border-white/65 shadow-[0_16px_42px_rgba(54,53,47,.14)] backdrop-blur-2xl">
        <header className="flex items-center justify-between px-5 pb-2 pt-4" data-tauri-drag-region>
          <div data-tauri-drag-region>
            <p className="m-0 text-11 font-medium tracking-[.16em] text-[#8f9086]" data-tauri-drag-region>{t('views.widget.brandingToday')}</p>
            <h1 className="mb-0 mt-1 text-lg font-semibold tracking-tight text-[#45453f]" data-tauri-drag-region>{t('views.widget.todayTasks')}</h1>
          </div>
          <button
            className="grid h-9 w-9 place-items-center rounded-full text-[#73766f] transition hover:bg-white/60 hover:text-[#536c61] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#718c7d]"
            type="button" aria-label={pinned ? t('views.widget.unpin') : t('views.widget.pin')} aria-pressed={pinned} onClick={() => void togglePin()}
          >{pinned ? <Pin size={16 * UI_SCALE} /> : <PinOff size={16 * UI_SCALE} />}</button>
        </header>

        <div className="px-5 pb-3 text-xs text-[#8a8981]">
          {formatDate(new Date(), { month: 'long', day: 'numeric', weekday: 'long' })}
          <span className="ml-2 text-[#a3a197]">{t('views.widget.incomplete', { count: todayTasks.filter((task) => task.status !== 'completed').length })}</span>
          {userId && <span className="ml-2">{t(displayedFocusStatus === 'running' ? 'views.focus.focusing' : displayedFocusStatus === 'paused' ? 'views.widget.focusPaused' : 'views.widget.noFocus')}</span>}
        </div>

        {!userId ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-7 text-center">
            <LockKeyhole size={23 * UI_SCALE} className="text-[#8e9b8f]" />
            <p className="m-0 text-sm leading-6 text-[#77786f]">{t('views.widget.signInPrompt')}</p>
            <button type="button" onClick={openMain} className="rounded-full bg-[#728c7d] px-4 py-2 text-xs font-medium text-white hover:bg-[#627c6d]">{t('views.widget.openDailyOS')}</button>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
              {todayTasks.length === 0 ? (
                <p className="px-3 py-7 text-center text-sm text-[#98978d]">{t('views.widget.noTasksToday')}</p>
              ) : todayTasks.map((task) => {
                const completed = task.status === 'completed';
                return (
                  <article key={task.id} className="group flex min-h-12 items-center gap-3 rounded-2xl px-2 transition hover:bg-white/35">
                    <button
                      type="button" onClick={() => void checkOff(task)} aria-label={completed ? t('views.widget.reopenTask') : t('views.widget.completeTask')}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#7c9383] hover:bg-white/65 focus-visible:outline-2 focus-visible:outline-[#718c7d]"
                    >{completed ? <Check size={17 * UI_SCALE} /> : <Circle size={17 * UI_SCALE} strokeWidth={1.7} />}</button>
                    <span className={`min-w-0 flex-1 truncate text-13 ${completed ? 'text-[#aaa99f] line-through' : 'text-[#53534c]'}`}>{task.title}</span>
                    {task.priority > 0 && <span aria-label={t('views.widget.priority', { priority: task.priority })} className="mr-1 h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: ['#b7b3a9', '#7C8AA5', '#F59E0B', '#E54D42'][task.priority] }} />}
                  </article>
                );
              })}
            </div>

            <form className="mx-4 mb-3 mt-1 flex items-center gap-2 rounded-2xl border border-white/70 bg-white/30 px-3 py-2" onSubmit={(event) => void quickAdd(event)}>
              <Plus size={16 * UI_SCALE} className="shrink-0 text-[#849587]" />
              <input
                aria-label={t('views.widget.addTaskToday')} className="min-w-0 flex-1 border-0 bg-transparent text-13 text-[#4e504a] outline-none placeholder:text-[#aaa99f]"
                placeholder={t('views.widget.addTaskTodayPlaceholder')} value={title} onChange={(event) => setTitle(event.currentTarget.value)}
              />
              {title.trim() && <button type="submit" className="rounded-full px-2 py-1 text-xs font-medium text-[#688171] hover:bg-white/55">{t('views.common.add')}</button>}
            </form>
          </>
        )}

        <footer className="flex items-center gap-3 border-t border-white/45 px-5 py-3">
          <label className="flex min-w-0 flex-1 items-center gap-2 text-11 text-[#898980]">
            <span className="shrink-0">{t('views.widget.opacity')}</span>
            <input className="morandi-slider min-w-0 flex-1" type="range" min="0.38" max="0.98" step="0.02" value={opacity} aria-label={t('views.widget.widgetOpacity')} onChange={(event) => changeOpacity(Number(event.currentTarget.value))} />
          </label>
          <span className="w-8 text-right text-10 tabular-nums text-[#98978d]">{Math.round(opacity * 100)}%</span>
        </footer>
        {error && <p role="status" className="m-0 px-5 pb-3 text-11 text-[#a86860]">{error}</p>}
      </section>
      <style>{`
        :root { background: transparent !important; }
        html, body, #root { min-width: 320px; min-height: 100%; margin: 0; background: transparent !important; }
        :root { --widget-opacity: .86; }
        .desktop-widget-panel { background: rgba(248, 247, 241, var(--widget-opacity, .86)); }
        @media (prefers-color-scheme: dark) {
          .desktop-widget-panel { background: rgba(37, 39, 38, var(--widget-opacity, .86)); border-color: rgba(255,255,255,.1); }
          .desktop-widget-shell { color: #e7e6df; }
        }
      `}</style>
    </main>
  );
}
