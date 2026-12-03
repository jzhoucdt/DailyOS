import { useI18n } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { displayTime } from './focusClock';

const PRESETS = [15, 25, 45, 60];
const MIN_CUSTOM_MINUTES = 1;
const MAX_CUSTOM_MINUTES = 180;
const READOUT_SPRING = { type: 'spring' as const, stiffness: 420, damping: 32, mass: 0.8 };

interface DialProps {
  mode: 'pomodoro' | 'stopwatch';
  /** Countdown: seconds left. Stopwatch: seconds elapsed. */
  seconds: number;
  /** Countdown: planned minutes. */
  plannedMinutes: number;
  /** True while a session exists (running or paused). */
  active: boolean;
  paused: boolean;
  busy?: boolean;
  size?: number;
  onChangeMinutes: (minutes: number) => void;
}

const TICKS = 60;

export function FocusDial({ mode, seconds, plannedMinutes, active, paused, busy, size = 252, onChangeMinutes }: DialProps) {
  const { t } = useI18n();
  const center = size / 2;
  const radius = center - 10;
  const total = plannedMinutes * 60;
  const progress = mode === 'pomodoro' ? (total > 0 ? Math.max(0, Math.min(1, 1 - seconds / total)) : 0) : 0;
  const angle = progress * 2 * Math.PI - Math.PI / 2;
  const circumference = 2 * Math.PI * radius;
  const litTicks = mode === 'stopwatch' && active ? (seconds % 60) + 1 : 0;
  const minuteOfHour = Math.floor(seconds / 60) % 60;
  const caption = paused ? t('views.focus.paused') : active ? (mode === 'pomodoro' ? t('views.focus.focusing') : t('views.focus.timing')) : mode === 'pomodoro' ? t('views.focus.ready') : t('views.focus.freeTimer');

  const idleCountdown = mode === 'pomodoro' && !active;
  const reduceMotion = useReducedMotion();
  const readoutTransition = reduceMotion ? { duration: 0 } : READOUT_SPRING;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  // Guards against double-commit (e.g. Enter closes the input, then blur fires).
  const settledRef = useRef(false);
  const editingOpen = editing && idleCountdown;

  useEffect(() => {
    if (!idleCountdown) setEditing(false);
  }, [idleCountdown]);

  useEffect(() => {
    if (editingOpen) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingOpen]);

  const startEditing = () => {
    if (busy) return;
    settledRef.current = false;
    setDraft(String(plannedMinutes));
    setEditing(true);
  };

  const commitEditing = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    const parsed = parseInt(draft, 10);
    setEditing(false);
    if (Number.isFinite(parsed)) {
      onChangeMinutes(Math.min(MAX_CUSTOM_MINUTES, Math.max(MIN_CUSTOM_MINUTES, parsed)));
    }
  };

  const cancelEditing = () => {
    settledRef.current = true;
    setEditing(false);
  };

  const applyPreset = (minutes: number) => {
    if (editingOpen) {
      settledRef.current = true;
      setEditing(false);
    }
    onChangeMinutes(minutes);
  };

  return (
    <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="absolute inset-0">
        {mode === 'pomodoro' ? (
          <>
            <circle cx={center} cy={center} r={radius} fill="none" strokeWidth="2.5" className="stroke-[color:var(--border-hairline)]" />
            <circle data-testid="dial-arc" cx={center} cy={center} r={radius} fill="none" strokeWidth="2.5" strokeLinecap="round" transform={`rotate(-90 ${center} ${center})`}
              strokeDasharray={circumference} strokeDashoffset={circumference * (1 - progress)}
              className="stroke-[color:var(--accent)] transition-[stroke-dashoffset] duration-500 ease-out" />
            {active && <circle cx={center + radius * Math.cos(angle)} cy={center + radius * Math.sin(angle)} r="4" className="fill-[color:var(--accent)]" />}
          </>
        ) : (
          Array.from({ length: TICKS }, (_, index) => {
            const lit = index < litTicks;
            const major = index % 5 === 0;
            const inner = radius - (major ? 13 : 8);
            const theta = (index / TICKS) * 2 * Math.PI - Math.PI / 2;
            return (
              <line key={index} data-lit={lit} x1={center + inner * Math.cos(theta)} y1={center + inner * Math.sin(theta)} x2={center + radius * Math.cos(theta)} y2={center + radius * Math.sin(theta)}
                strokeWidth={major ? 2.5 : 1.5} strokeLinecap="round"
                className={`transition-colors duration-300 ${lit ? 'stroke-[color:var(--accent)]' : 'stroke-[#DEE0E3] dark:stroke-[#33353B]'}`} />
            );
          })
        )}
      </svg>

      <div className="relative flex flex-col items-center text-center">
        <span className="text-xs text-[color:var(--text-muted)] mb-1">{caption}</span>
        <div className="relative h-[calc(52*var(--u))] w-44">
          <AnimatePresence initial={false}>
            {editingOpen ? (
              <motion.div key="edit" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={readoutTransition}
                className="absolute inset-0 flex flex-col items-center justify-center">
                <div className="flex items-center gap-1.5">
                  <input ref={inputRef} type="text" inputMode="numeric" maxLength={3} value={draft} aria-label={t('views.focus.customMinutes')}
                    onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
                    onBlur={commitEditing}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); commitEditing(); }
                      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEditing(); }
                    }}
                    className="h-8 w-16 rounded-full bg-white px-2 text-center text-xl font-semibold tabular-nums text-[color:var(--text-primary)] outline-none ring-2 ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] dark:bg-[#17181B] dark:text-[color:var(--text-primary)]" />
                  <span className="text-xs text-[color:var(--text-muted)]">{t('views.common.minutes')}</span>
                </div>
                <span className="mt-0.5 text-10 leading-none text-[color:var(--text-muted)]">{t('views.focus.confirmMinutes')}</span>
              </motion.div>
            ) : (
              <motion.div key="readout" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={readoutTransition}
                whileHover={idleCountdown && !busy && !reduceMotion ? { scale: 1.04 } : undefined}
                role={idleCountdown ? 'button' : undefined} tabIndex={idleCountdown && !busy ? 0 : undefined}
                title={idleCountdown ? t('views.focus.customizeDuration') : undefined}
                onClick={idleCountdown ? startEditing : undefined}
                onKeyDown={idleCountdown ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); startEditing(); } } : undefined}
                className={`absolute inset-0 flex items-center justify-center text-52 font-semibold tracking-tight font-mono-num tabular-nums leading-none text-[color:var(--text-primary)] ${idleCountdown && !busy ? 'cursor-pointer transition-colors hover:text-[color:var(--accent)]' : ''}`}>
                {displayTime(seconds)}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {mode === 'stopwatch' && active && <span className="mt-1.5 text-11 tabular-nums text-[color:var(--text-muted)]">{t('views.focus.minuteCount', { count: minuteOfHour })}</span>}
        {mode === 'pomodoro' && !active && (
          <div className="mt-3 flex items-center gap-1">
            {PRESETS.map((minutes) => (
              <button key={minutes} type="button" disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={() => applyPreset(minutes)} aria-pressed={plannedMinutes === minutes}
                className={`px-2 py-0.5 rounded-md text-11-5 tabular-nums active:scale-[0.97] transition-all disabled:opacity-40 ${plannedMinutes === minutes ? 'bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] text-[color:var(--accent)] font-semibold' : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'}`}>
                {minutes}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
