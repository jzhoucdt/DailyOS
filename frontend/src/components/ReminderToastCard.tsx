import { useI18n } from '../i18n';
import { motion, useReducedMotion } from 'motion/react';
import { Check, Clock3, Repeat2, Target, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReminderCard } from '../native/reminderBus';
import { formatReminderTime } from '../native/reminderTiming';

const UI_SCALE = 1.1;

interface ReminderCardInfo { repeats: boolean; list?: string }

interface Props {
  card: ReminderCard;
  info: ReminderCardInfo;
  queued: number;
  /** Render as a stacked inline card (desktop reminder window) instead of a fixed floating card. */
  inline?: boolean;
  onFocus: () => void;
  onComplete: () => void;
  onSnooze: (minutes: number) => void;
  onClose: () => void;
}

const snoozeChoices = [5, 15, 60];

let audio: AudioContext | undefined;
/** Gentle two-note chime; silently does nothing when Web Audio is unavailable or still locked. */
export function playReminderChime(): void {
  try {
    const Ctor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    audio ??= new Ctor();
    const ctx = audio;
    void ctx.resume().catch(() => undefined);
    const begin = ctx.currentTime + 0.02;
    [659.25, 880].forEach((frequency, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = begin + index * 0.18;
      osc.type = 'sine';
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.16, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.75);
    });
  } catch { /* Audio is optional. */ }
}

export function ReminderToastCard({ card, info, queued, inline = false, onFocus, onComplete, onSnooze, onClose }: Props) {
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const [menu, setMenu] = useState(false);
  const timing = card.timing ?? { startAt: new Date(card.at).toISOString(), endAt: null, isAllDay: false, timezone: null };
  const openLabel = t(inline ? 'views.reminder.openTask' : 'views.reminder.enterFocus');
  const titleClassName = 'text-16 font-semibold leading-snug text-[color:var(--text-primary)] break-words';
  const bodyClassName = 'text-13 text-slate-500 dark:text-slate-400 line-clamp-2 mt-1 whitespace-pre-line';

  useEffect(() => {
    setMenu(false);
    if (!card.persistent) return;
    let timer = 0;
    const loop = () => {
      timer = window.setTimeout(() => { playReminderChime(); loop(); }, 45_000 + Math.random() * 15_000);
    };
    playReminderChime();
    loop();
    return () => window.clearTimeout(timer);
  }, [card.key, card.persistent]);

  return <motion.div role="alertdialog" aria-label={t('views.reminder.taskTitle', { title: card.title })}
    initial={reduced ? false : { opacity: 0, y: 28, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
    exit={reduced ? { opacity: 0 } : { opacity: 0, y: 20, scale: .98 }} transition={{ duration: reduced ? 0 : .22, ease: [.22, 1, .36, 1] }}
    className={`${inline ? 'relative w-full' : 'fixed bottom-5 right-5 max-md:bottom-20 z-[120] w-[348px]'} max-w-[calc(100vw-24px)] rounded-2xl bg-white dark:bg-[#1E222B] reminder-card-shadow border border-slate-200/80 dark:border-slate-700/70 p-4`}>
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2 text-12 font-medium text-[color:var(--accent)]">
        <span className="grid size-5 shrink-0 place-items-center rounded-md bg-[color:var(--accent)] text-[color:var(--on-accent)]"><Clock3 size={12 * UI_SCALE} aria-hidden="true" /></span>
        <span className="truncate tabular-nums">{formatReminderTime(timing)}</span>
        {info.repeats && <Repeat2 size={13 * UI_SCALE} className="shrink-0 text-slate-400" aria-label={t('views.reminder.repeatTask')} />}
        {info.list && <span className="truncate text-11 font-normal text-slate-400">{info.list}</span>}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <button type="button" title={openLabel} aria-label={openLabel} onClick={onFocus}
          className="grid size-7 place-items-center rounded-full text-[color:var(--accent)] hover:bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] active:scale-95 transition-all"><Target size={17 * UI_SCALE} aria-hidden="true" /></button>
        <button type="button" title={t('views.common.close')} aria-label={t('views.reminder.closeReminder')} onClick={onClose}
          className="grid size-7 place-items-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 active:scale-95 transition-all"><X size={16 * UI_SCALE} aria-hidden="true" /></button>
      </div>
    </div>
    {inline ? (
      <button type="button" title={openLabel} onClick={onFocus} className="mt-2.5 block w-full text-left">
        <span className={`block ${titleClassName}`}>{card.title}</span>
        {card.body.trim() && <span className={bodyClassName}>{card.body}</span>}
      </button>
    ) : (
      <>
        <h3 className={`mt-2.5 ${titleClassName}`}>{card.title}</h3>
        {card.body.trim() && <p className={bodyClassName}>{card.body}</p>}
      </>
    )}
    {queued > 0 && <p className="mt-1.5 text-11 text-slate-400">{t(queued === 1 ? 'views.reminder.oneQueued' : 'views.reminder.queued', { count: queued })}</p>}
    <div className="relative mt-3.5 grid grid-cols-2 gap-2">
      <button type="button" onClick={onComplete}
        className="inline-flex h-9 items-center justify-center gap-1 rounded-full bg-[color:var(--accent)] hover:bg-[color:var(--accent-hover)] text-13 font-medium text-[color:var(--on-accent)] active:scale-[0.97] transition-all"><Check size={14 * UI_SCALE} aria-hidden="true" />{t('views.common.done')}</button>
      <button type="button" aria-expanded={menu} onClick={() => setMenu((open) => !open)}
        className="inline-flex h-9 items-center justify-center rounded-full border border-slate-200 dark:border-slate-700/70 text-13 font-medium text-slate-700 dark:text-[color:var(--text-primary)] hover:bg-slate-50 dark:hover:bg-white/5 active:scale-[0.97] transition-all">{t('views.reminder.snooze')}</button>
      {menu && <div role="menu" className="absolute bottom-11 right-0 z-10 grid w-[calc(50%-4px)] gap-0.5 rounded-xl border border-slate-200 dark:border-slate-700/70 bg-white dark:bg-[#1E222B] p-1 shadow-lg animate-fade-in">
        {snoozeChoices.map((minutes) => <button type="button" role="menuitem" key={minutes} onClick={() => onSnooze(minutes)}
          className="rounded-lg px-2.5 py-1.5 text-left text-12-5 text-slate-700 dark:text-[color:var(--text-primary)] hover:bg-slate-50 dark:hover:bg-white/5">{minutes === 60 ? t('views.reminder.snoozeHour') : t('views.reminder.snoozeMinutes', { count: minutes })}</button>)}
      </div>}
    </div>
  </motion.div>;
}
