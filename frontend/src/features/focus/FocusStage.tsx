import { useI18n } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { CheckCircle2, ChevronRight, Pause, Play, Plus, X } from 'lucide-react';
import type { Habit, Task } from '../../types';
import { FocusDial } from './FocusDial';
import { FocusTargetPicker, type FocusTarget } from './FocusTargetPicker';

interface Props {
  mode: 'pomodoro' | 'stopwatch';
  onChangeMode: (mode: 'pomodoro' | 'stopwatch') => void;
  seconds: number;
  plannedMinutes: number;
  onChangeMinutes: (minutes: number) => void;
  hasSession: boolean;
  running: boolean;
  busy?: boolean;
  notice?: string;
  toast?: string;
  tasks: Task[];
  habits: Habit[];
  target: FocusTarget;
  onPickTarget: (target: FocusTarget) => void;
  onToggleRun: () => void;
  onFinish: () => void;
  onAbandon: () => void;
  onAddManual: () => void;
  isMobile?: boolean;
}

const spring = { type: 'spring', stiffness: 420, damping: 32 } as const;

export function FocusStage({
  mode, onChangeMode, seconds, plannedMinutes, onChangeMinutes, hasSession, running, busy, notice, toast,
  tasks, habits, target, onPickTarget, onToggleRun, onFinish, onAbandon, onAddManual, isMobile = false,
}: Props) {
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const [picking, setPicking] = useState(false);
  const [confirmingAbandon, setConfirmingAbandon] = useState(false);
  const abandonTimeoutRef = useRef<number | undefined>(undefined);

  const label = target?.kind === 'task' ? tasks.find((task) => task.id === target.id)?.title
    : target?.kind === 'habit' ? habits.find((habit) => habit.id === target.id)?.name : undefined;
  const modeLocked = hasSession || busy;

  // Clear abandon confirmation timer on unmount or when session ends
  useEffect(() => {
    if (!hasSession) {
      window.clearTimeout(abandonTimeoutRef.current);
      setConfirmingAbandon(false);
    }
  }, [hasSession]);

  useEffect(() => {
    return () => window.clearTimeout(abandonTimeoutRef.current);
  }, []);

  const handleAbandonClick = () => {
    if (!confirmingAbandon) {
      setConfirmingAbandon(true);
      window.clearTimeout(abandonTimeoutRef.current);
      abandonTimeoutRef.current = window.setTimeout(() => setConfirmingAbandon(false), 3000);
    } else {
      window.clearTimeout(abandonTimeoutRef.current);
      setConfirmingAbandon(false);
      onAbandon();
    }
  };

  return (
    <div className="flex flex-col min-w-0 min-h-[calc(100dvh-5rem)] lg:min-h-0 lg:overflow-y-auto">
      <div className="relative w-full shrink-0 flex items-center justify-between gap-2">
        <h1 className="text-22 font-semibold tracking-tight text-[color:var(--text-primary)] whitespace-nowrap">{t('views.focus.pomodoroFocus')}</h1>
        <div className="inline-flex items-center gap-0.5 p-1 rounded-full bg-[color:var(--surface-subtle)] border border-[color:var(--border-hairline)]">
          {([['pomodoro', t('views.focus.pomodoro')], ['stopwatch', t('views.focus.stopwatch')]] as const).map(([value, text]) => (
            <button key={value} type="button" disabled={modeLocked} onClick={() => onChangeMode(value)} aria-pressed={mode === value}
              className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-all disabled:cursor-not-allowed ${mode === value ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] shadow-xs' : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'}`}>
              {text}
            </button>
          ))}
        </div>
        <button type="button" onClick={onAddManual} aria-label={t('views.focus.logSession')} title={t('views.focus.logSession')}
          className="w-8 h-8 rounded-xl border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)] hover:text-[color:var(--accent)] flex items-center justify-center active:scale-[0.95] transition-all">
          <Plus className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center py-8">
      <div className="relative mb-6">
        <button type="button" disabled={busy} onClick={() => setPicking((open) => !open)} aria-haspopup="dialog" aria-expanded={picking}
          className="inline-flex items-center gap-0.5 max-w-[240px] rounded-full bg-[color:var(--surface-subtle)] px-3.5 py-1.5 text-13 font-medium text-[color:var(--text-primary)] hover:bg-[#ECE9E2] dark:hover:bg-[#262421] active:scale-[0.97] transition-all disabled:opacity-60">
          <span className="truncate">{label ?? t('views.nav.focus')}</span><ChevronRight className="w-3.5 h-3.5 shrink-0 text-[color:var(--text-muted)]" />
        </button>
        {picking && <FocusTargetPicker className="absolute left-1/2 -translate-x-1/2 top-full mt-2" tasks={tasks} habits={habits} target={target} onPick={onPickTarget} onClose={() => setPicking(false)} />}
      </div>

      <FocusDial mode={mode} seconds={seconds} plannedMinutes={plannedMinutes} active={hasSession} paused={hasSession && !running} busy={busy} size={isMobile ? 232 : 256} onChangeMinutes={onChangeMinutes} />

      <LayoutGroup>
        <motion.div layout={reduced ? false : 'position'} transition={spring} className="flex items-center justify-center gap-3 mt-8">
          <motion.button layout={reduced ? false : true} type="button" disabled={busy} onClick={onToggleRun} transition={spring}
            className="px-10 h-11 rounded-full bg-[color:var(--accent)] text-[color:var(--on-accent)] text-sm font-medium shadow-sm hover:opacity-95 active:scale-[0.97] whitespace-nowrap disabled:opacity-60">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span key={running ? 'pause' : hasSession ? 'resume' : 'start'} className="flex items-center gap-2"
                initial={reduced ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduced ? 0 : -5 }} transition={{ duration: reduced ? 0 : 0.18 }}>
                {running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                <span>{running ? t('views.focus.pause') : hasSession ? t('views.focus.continue') : t('views.focus.start')}</span>
              </motion.span>
            </AnimatePresence>
          </motion.button>
          <AnimatePresence initial={false}>
            {hasSession && (
              <>
                <motion.button layout={reduced ? false : 'position'} type="button" disabled={busy} onClick={onFinish} title={t('views.focus.finishAndRecord')}
                  initial={reduced ? false : { opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: reduced ? 1 : 0.92 }}
                  className="h-11 px-5 rounded-full border border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] text-[#2DBE60] hover:bg-[#2DBE60]/10 flex items-center gap-1.5 text-sm active:scale-[0.97] transition-all whitespace-nowrap">
                  <CheckCircle2 className="w-4 h-4" />{t('views.focus.finish')}
                </motion.button>
                <motion.button layout={reduced ? false : 'position'} type="button" disabled={busy} onClick={handleAbandonClick} title={t('views.focus.abandonSession')}
                  initial={reduced ? false : { opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: reduced ? 1 : 0.92 }}
                  className={`h-11 px-4 rounded-full border text-sm active:scale-[0.97] transition-all whitespace-nowrap ${confirmingAbandon ? 'border-[color:var(--priority-high)] bg-[color:var(--priority-high)]/10 text-[color:var(--priority-high)]' : 'border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]'}`}>
                  <X className="w-4 h-4" />
                </motion.button>
              </>
            )}
          </AnimatePresence>
        </motion.div>
      </LayoutGroup>

      {notice && <p role="status" className="mt-4 text-xs text-[color:var(--priority-high)]">{notice}</p>}
      {toast && <p role="status" aria-live="polite" className="mt-4 rounded-full bg-[color:var(--surface-subtle)] border border-[color:var(--border-hairline)] px-3.5 py-1.5 text-xs text-[color:var(--text-secondary)] animate-fade-in">{toast}</p>}
      {confirmingAbandon && <p role="status" className="mt-2 text-xs text-[color:var(--text-secondary)]">{t('views.focus.abandonConfirm')}</p>}
      </div>
    </div>
  );
}
