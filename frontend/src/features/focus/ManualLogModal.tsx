import { useEffect, useState } from 'react';
import { Link2, X } from 'lucide-react';
import type { Habit, Task } from '../../types';
import { currentDate, toIso } from '../tasks/taskData';
import { formatDuration } from './focusStats';
import { FocusTargetPicker, type FocusTarget } from './FocusTargetPicker';

export interface ManualLogInput {
  startedAt: string;
  endedAt: string;
  actualSeconds: number;
  target: FocusTarget;
  note: string;
}

interface Props {
  tasks: Task[];
  habits: Habit[];
  initialTarget: FocusTarget;
  busy?: boolean;
  onClose: () => void;
  onSubmit: (input: ManualLogInput) => Promise<boolean>;
}

const field = 'w-full rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] px-3 py-2 text-13 text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--accent)]';

export function ManualLogModal({ tasks, habits, initialTarget, busy, onClose, onSubmit }: Props) {
  const [date, setDate] = useState(currentDate());
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('09:25');
  const [target, setTarget] = useState<FocusTarget>(initialTarget);
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);

  const startIso = toIso(`${date}T${start}`);
  const endIso = toIso(`${date}T${end}`);
  const seconds = startIso && endIso ? Math.round((Date.parse(endIso) - Date.parse(startIso)) / 1000) : 0;
  const label = target?.kind === 'task' ? tasks.find((task) => task.id === target.id)?.title
    : target?.kind === 'habit' ? habits.find((habit) => habit.id === target.id)?.name : undefined;

  const submit = async () => {
    if (!startIso || !endIso || seconds < 60) { setError('结束时间需至少晚于开始时间 1 分钟'); return; }
    if (Date.parse(endIso) > Date.now()) { setError('不能补录未来的专注'); return; }
    if (await onSubmit({ startedAt: startIso, endedAt: endIso, actualSeconds: seconds, target, note: note.trim() })) onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 dark:bg-black/50" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="补录专注记录" className="relative w-full max-w-sm rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] p-5 space-y-3.5 animate-fade-in">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">补录专注记录</h2>
          <button type="button" onClick={onClose} aria-label="关闭" className="p-1 rounded-lg text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]"><X className="w-4 h-4" /></button>
        </div>
        <input type="date" aria-label="日期" value={date} max={currentDate()} onChange={(event) => setDate(event.target.value)} className={field} />
        <div className="grid grid-cols-2 gap-2">
          <input type="time" aria-label="开始时间" value={start} onChange={(event) => setStart(event.target.value)} className={field} />
          <input type="time" aria-label="结束时间" value={end} onChange={(event) => setEnd(event.target.value)} className={field} />
        </div>
        <p className="text-xs tabular-nums text-[color:var(--text-secondary)]">时长 {seconds >= 60 ? formatDuration(seconds) : '—'}</p>
        <div className="relative">
          <button type="button" onClick={() => setPicking((open) => !open)} className={`${field} flex items-center justify-between text-left`}>
            <span className="truncate">{label ?? '关联任务 / 习惯（可选）'}</span><Link2 className="w-3.5 h-3.5 shrink-0 text-[color:var(--text-muted)]" />
          </button>
          {picking && <FocusTargetPicker className="absolute left-0 top-full mt-1" tasks={tasks} habits={habits} target={target} onPick={setTarget} onClose={() => setPicking(false)} />}
        </div>
        <textarea aria-label="专注笔记" value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="记录你的想法..." className={`${field} resize-none`} />
        {error && <p role="alert" className="text-xs text-[color:var(--priority-high)]">{error}</p>}
        <button type="button" disabled={busy} onClick={() => void submit()} className="w-full h-10 rounded-xl bg-[color:var(--accent)] text-[color:var(--on-accent)] text-sm font-medium disabled:opacity-40 hover:opacity-95 active:scale-[0.97] transition-all">保存记录</button>
      </div>
    </div>
  );
}
