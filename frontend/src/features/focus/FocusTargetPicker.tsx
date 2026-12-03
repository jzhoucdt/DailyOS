import { useI18n } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { Check, Search } from 'lucide-react';
import type { Habit, Task } from '../../types';

export type FocusTarget = { kind: 'task' | 'habit'; id: string } | null;

interface Props {
  tasks: Task[];
  habits: Habit[];
  target: FocusTarget;
  onPick: (target: FocusTarget) => void;
  onClose: () => void;
  className?: string;
}

/** Searchable popover for linking a focus session to a task or habit. */
export function FocusTargetPicker({ tasks, habits, target, onPick, onClose, className = '' }: Props) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'task' | 'habit'>(target?.kind ?? 'task');
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const down = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) onClose(); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [onClose]);

  const needle = query.trim().toLowerCase();
  const items = tab === 'task'
    ? tasks.filter((task) => !task.completed && task.title.toLowerCase().includes(needle)).map((task) => ({ id: task.id, label: task.title, color: undefined as string | undefined }))
    : habits.filter((habit) => !habit.archived && habit.name.toLowerCase().includes(needle)).map((habit) => ({ id: habit.id, label: habit.name, color: habit.color }));

  return (
    <div ref={root} role="dialog" aria-label={t('views.focus.linkTarget')}
      className={`z-30 w-72 rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] p-2 animate-fade-in ${className}`}>
      <div className="inline-flex w-full items-center gap-0.5 p-0.5 rounded-lg bg-[color:var(--surface-subtle)]">
        {(['task', 'habit'] as const).map((item) => (
          <button key={item} type="button" onClick={() => setTab(item)} aria-pressed={tab === item}
            className={`flex-1 py-1 rounded-md text-xs font-medium transition-all ${tab === item ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] shadow-xs' : 'text-[color:var(--text-secondary)]'}`}>
            {item === 'task' ? t('views.nav.tasks') : t('views.nav.habits')}
          </button>
        ))}
      </div>
      <label className="mt-2 flex items-center gap-1.5 rounded-lg bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] px-2.5 py-1.5">
        <Search className="w-3.5 h-3.5 text-[color:var(--text-muted)]" />
        <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tab === 'task' ? t('views.focus.searchTasks') : t('views.focus.searchHabits')}
          className="flex-1 min-w-0 bg-transparent text-13 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none" />
      </label>
      <div className="mt-1.5 max-h-56 overflow-y-auto">
        <button type="button" onClick={() => { onPick(null); onClose(); }}
          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-13 text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]">
          {t('views.focus.unlinkedFocus')}{!target && <Check className="w-3.5 h-3.5 text-[color:var(--accent)]" />}
        </button>
        {items.length === 0 && <p className="px-2.5 py-4 text-center text-xs text-[color:var(--text-muted)]">{t('views.focus.noMatches')}</p>}
        {items.map((item) => {
          const selected = target?.kind === tab && target.id === item.id;
          return (
            <button key={item.id} type="button" onClick={() => { onPick({ kind: tab, id: item.id }); onClose(); }}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-13 text-left text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]">
              {item.color && <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.color }} />}
              <span className="flex-1 min-w-0 truncate">{item.label}</span>
              {selected && <Check className="w-3.5 h-3.5 shrink-0 text-[color:var(--accent)]" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
