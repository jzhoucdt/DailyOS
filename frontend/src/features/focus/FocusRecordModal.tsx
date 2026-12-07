import { useI18n } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { Link2, Trash2, X } from 'lucide-react';
import type { Habit, Task } from '../../types';
import type { FocusSession } from '../../types/domain';
import { dayLabel, formatDuration, sessionClockRange, sessionDay } from './focusStats';
import { FocusTargetPicker, type FocusTarget } from './FocusTargetPicker';

interface Props {
  session: FocusSession;
  target: FocusTarget;
  tasks: Task[];
  habits: Habit[];
  busy?: boolean;
  onClose: () => void;
  onSaveNote: (note: string) => Promise<boolean>;
  onRelink: (target: FocusTarget) => void;
  onDelete: () => Promise<boolean>;
}

/** Focus session detail dialog for linking a target, editing notes, and deleting the session. */
export function FocusRecordModal({ session, target, tasks, habits, busy, onClose, onSaveNote, onRelink, onDelete }: Props) {
  const { t } = useI18n();
  const [note, setNote] = useState(session.note ?? '');
  const [picking, setPicking] = useState(false);
  const range = sessionClockRange(session);
  const title = target?.kind === 'task' ? tasks.find((task) => task.id === target.id)?.title
    : target?.kind === 'habit' ? habits.find((habit) => habit.id === habit.id)?.name : undefined;

  const dirty = note.trim() !== (session.note ?? '').trim();

  const closeRef = useRef<(() => Promise<void>) | undefined>(undefined);
  closeRef.current = async () => {
    if (dirty && !await onSaveNote(note.trim())) return;
    onClose();
  };

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void closeRef.current?.();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 dark:bg-black/50" onMouseDown={(event) => { if (event.target === event.currentTarget) void closeRef.current?.(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('views.focus.history')}
        className="relative w-full max-w-md rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] p-5 animate-fade-in">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">{t('views.focus.history')}</h2>
          <button type="button" onClick={() => void closeRef.current?.()} aria-label={t('views.common.close')} className="p-1 rounded-lg text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]"><X className="w-4 h-4" /></button>
        </div>

        <div className="relative flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-15 font-medium text-[color:var(--text-primary)]">{title ?? t('views.focus.freeFocus')}</span>
          <button type="button" onClick={() => setPicking((open) => !open)} aria-label={t('views.focus.changeLink')} title={t('views.focus.changeLink')}
            className="p-1.5 rounded-lg text-[color:var(--text-secondary)] hover:text-[color:var(--accent)] hover:bg-[color:var(--surface-hover)]"><Link2 className="w-4 h-4" /></button>
          {picking && <FocusTargetPicker className="absolute right-0 top-full mt-1" tasks={tasks} habits={habits} target={target} onPick={onRelink} onClose={() => setPicking(false)} />}
        </div>

        <p className="mt-1 text-xs tabular-nums text-[color:var(--text-secondary)]">
          {dayLabel(sessionDay(session))} {range.start} - {range.end} · {formatDuration(session.actualSeconds)}
        </p>

        <label htmlFor="focus-record-note" className="mt-5 block text-xs font-medium text-[color:var(--text-secondary)]">{t('views.focus.note')}</label>
        <textarea id="focus-record-note" value={note} onChange={(event) => setNote(event.target.value)} rows={5} placeholder={t('views.focus.notePlaceholder')}
          className="mt-1.5 w-full resize-none rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] px-3 py-2.5 text-13 leading-relaxed text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent)]" />

        <div className="mt-4 flex items-center justify-end">
          <button type="button" disabled={busy} onClick={() => void onDelete().then((deleted) => { if (deleted) onClose(); })} aria-label={t('views.focus.deleteSession')} title={t('views.focus.deleteSession')}
            className="p-2 rounded-xl text-[color:var(--priority-high)] hover:bg-[color:color-mix(in_srgb,var(--priority-high)_10%,transparent)] disabled:opacity-40 active:scale-[0.95] transition-all"><Trash2 className="w-4 h-4" /></button>
        </div>
      </div>
    </div>
  );
}
