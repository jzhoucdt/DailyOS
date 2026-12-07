import { useI18n } from '../../i18n';
import { useState, useEffect } from 'react';
import { Coffee, Pause, Play, X } from 'lucide-react';
import { displayTime } from './focusClock';

interface Props {
  startedAt: number;
  plannedMinutes: number;
  paused: boolean;
  pausedAt: number | null;
  totalPausedMs: number;
  onTogglePause: () => void;
  onSkip: () => void;
}

export function FocusBreakView({ startedAt, plannedMinutes, paused, pausedAt, totalPausedMs, onTogglePause, onSkip }: Props) {
  const { t } = useI18n();
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (paused) return;
    const update = () => setNow(Date.now());
    update();
    const interval = window.setInterval(update, 250);
    document.addEventListener('visibilitychange', update);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', update); };
  }, [paused]);

  const elapsed = paused && pausedAt !== null
    ? Math.floor((pausedAt - startedAt - totalPausedMs) / 1000)
    : Math.floor((now - startedAt - totalPausedMs) / 1000);
  const remaining = Math.max(0, plannedMinutes * 60 - elapsed);

  return (
    <div className="flex-1 flex flex-col items-center justify-center min-h-[calc(100dvh-5rem)] lg:min-h-0 py-8">
      <div className="flex flex-col items-center gap-6">
        <div className="w-16 h-16 rounded-full bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_18%,transparent)] flex items-center justify-center">
          <Coffee className="w-8 h-8 text-[color:var(--accent)]" />
        </div>

        <div className="text-center">
          <h2 className="text-lg font-semibold text-[color:var(--text-primary)]">{t('views.focus.breakTime')}</h2>
          <p className="mt-1 text-sm text-[color:var(--text-secondary)]">{paused ? t('views.focus.paused') : t('views.focus.relaxing')}</p>
        </div>

        <div className="text-80 font-semibold font-mono-num tabular-nums text-[color:var(--text-primary)]">
          {displayTime(remaining)}
        </div>

        <div className="flex items-center gap-3">
          <button type="button" onClick={onTogglePause}
            className="h-11 px-6 rounded-full bg-[color:var(--accent)] text-[color:var(--on-accent)] text-sm font-medium shadow-sm hover:opacity-95 active:scale-[0.97] transition-all flex items-center gap-2">
            {paused ? <Play className="w-4 h-4 fill-current" /> : <Pause className="w-4 h-4" />}
            <span>{paused ? t('views.focus.continue') : t('views.focus.pause')}</span>
          </button>

          <button type="button" onClick={onSkip}
            className="h-11 px-5 rounded-full border border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] text-sm active:scale-[0.97] transition-all flex items-center gap-1.5">
            <X className="w-4 h-4" />{t('views.focus.skipBreak')}
          </button>
        </div>

        <p className="text-xs text-[color:var(--text-muted)]">{t('views.focus.breakNote')}</p>
      </div>
    </div>
  );
}
