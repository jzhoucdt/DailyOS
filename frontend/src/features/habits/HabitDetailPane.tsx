import { useState } from 'react';
import { Archive, ArchiveRestore, ChevronLeft, ChevronRight, Pencil, Trash2, X } from 'lucide-react';
import type { Habit } from '../../types';
import type { HabitCheckin } from '../../types/domain';
import { dayKey } from '../../utils/viewData';
import { WEEKDAY_LABELS } from './habitSchedule';
import { checkinDates, monthStats } from './habitStats';

interface Props {
  habit: Habit;
  checkins: HabitCheckin[];
  now: Date;
  onToggleDate: (id: string, date: string) => void;
  onToggleArchive: (habit: Habit) => void;
  onEdit: (habit: Habit) => void;
  onDelete: (habit: Habit) => void;
  onClose?: () => void;
}

const card = 'rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)]';
const action = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all';

export function HabitDetailPane({ habit, checkins, now, onToggleDate, onToggleArchive, onEdit, onDelete, onClose }: Props) {
  const [month, setMonth] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const [confirming, setConfirming] = useState(false);
  const dates = checkinDates(checkins, habit.id);
  const stats = monthStats(dates, month, now);
  const today = dayKey(now);
  const lead = (month.getDay() + 6) % 7;
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array<null>(lead).fill(null), ...Array.from({ length }, (_, index) => index + 1)];
  const keyOf = (day: number) => dayKey(new Date(month.getFullYear(), month.getMonth(), day));
  const isCurrentMonth = month.getFullYear() === now.getFullYear() && month.getMonth() === now.getMonth();
  const shiftMonth = (delta: number) => setMonth((value) => new Date(value.getFullYear(), value.getMonth() + delta, 1));
  const log = [...dates.entries()].filter(([key]) => key.startsWith(stats.prefix)).sort(([a], [b]) => b.localeCompare(a)).slice(0, 8);
  const statCards: [string, string][] = [
    ['月打卡', `${stats.monthDone}天`], ['总打卡', `${dates.size}天`],
    ['月完成率', `${stats.rate}%`], ['当前连续', `${habit.streak}天`],
  ];

  return (
    <div className="flex flex-col gap-4 p-5">
      <div className="flex items-center gap-3">
        <span className="w-11 h-11 rounded-full flex items-center justify-center text-white text-base font-semibold shrink-0" style={{ backgroundColor: habit.color }}>{habit.name.slice(0, 1)}</span>
        <div className="min-w-0 flex-1">
          <h2 className="text-17 font-semibold text-[color:var(--text-primary)] truncate">{habit.name}</h2>
          <p className="text-xs text-[color:var(--text-secondary)] truncate">{habit.targetLabel}</p>
        </div>
        {onClose && <button type="button" onClick={onClose} aria-label="关闭详情" className="p-1.5 text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"><X className="w-4 h-4" /></button>}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <button type="button" onClick={() => onEdit(habit)} className={action}><Pencil className="w-3.5 h-3.5" />编辑</button>
        <button type="button" onClick={() => onToggleArchive(habit)} className={action}>
          {habit.archived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}{habit.archived ? '恢复' : '归档'}
        </button>
        {confirming ? (
          <>
            <button type="button" onClick={() => onDelete(habit)} className={`${action} !text-[color:var(--priority-high)]`}>确认删除</button>
            <button type="button" onClick={() => setConfirming(false)} className={action}>取消</button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirming(true)} className={`${action} hover:!text-[color:var(--priority-high)]`}><Trash2 className="w-3.5 h-3.5" />删除</button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {statCards.map(([label, value]) => (
          <div key={label} className={`${card} p-3.5`}>
            <div className="text-xs text-[color:var(--text-secondary)]">{label}</div>
            <div className="text-xl font-semibold tabular-nums mt-1" style={{ color: habit.color }}>{value}</div>
          </div>
        ))}
      </div>
      <div className={`${card} p-4`}>
        <div className="flex items-center justify-between mb-3">
          <button type="button" onClick={() => shiftMonth(-1)} aria-label="上个月" className="p-1 text-[color:var(--text-secondary)]"><ChevronLeft className="w-4 h-4" /></button>
          <span className="text-sm font-semibold text-[color:var(--text-primary)] tabular-nums">{month.getFullYear()}年{month.getMonth() + 1}月</span>
          <button type="button" onClick={() => shiftMonth(1)} disabled={isCurrentMonth} aria-label="下个月" className="p-1 text-[color:var(--text-secondary)] disabled:opacity-30"><ChevronRight className="w-4 h-4" /></button>
        </div>
        <div className="grid grid-cols-7 gap-y-1.5 text-center">
          {WEEKDAY_LABELS.map((label) => <span key={label} className="text-10 text-[color:var(--text-muted)]">{label}</span>)}
          {cells.map((day, index) => {
            if (day === null) return <span key={`blank-${index}`} />;
            const key = keyOf(day);
            const done = dates.has(key);
            const future = key > today;
            return (
              <button key={key} type="button" disabled={future} onClick={() => onToggleDate(habit.id, key)} aria-pressed={done} aria-label={`${month.getMonth() + 1}月${day}日打卡`}
                className={`mx-auto w-8 h-8 grid place-items-center rounded-full text-xs tabular-nums transition-all ${done ? 'text-white font-medium' : 'text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]'} ${future ? 'opacity-30' : 'active:scale-[0.92]'} ${key === today && !done ? 'ring-1 ring-[color:var(--accent)]' : ''}`}
                style={done ? { backgroundColor: habit.color } : undefined}>
                <span className="habit-day-number">{day}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className={`${card} p-4`}>
        <h3 className="text-sm font-semibold text-[color:var(--text-primary)] mb-2">本月打卡日志</h3>
        {log.length ? (
          <ul className="divide-y divide-[color:color-mix(in_srgb,var(--border-hairline)_80%,transparent)]">
            {log.map(([key, row]) => (
              <li key={key} className="flex items-center justify-between gap-3 py-2 text-xs">
                <span className="tabular-nums text-[color:var(--text-primary)]">{Number(key.slice(5, 7))}月{Number(key.slice(8))}日{row.count > 1 ? ` · ${row.count} 次` : ''}</span>
                <span className="truncate text-[color:var(--text-muted)]">{row.note ?? ''}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-[color:var(--text-muted)] py-3 text-center">这个月还没有打卡记录</p>}
      </div>
    </div>
  );
}
