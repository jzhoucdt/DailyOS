import { useI18n } from '../../i18n';
import { useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEntities } from '../../runtime';
import { localDateTime, timezone } from '../tasks/taskData';
import { calendarDay, calendarOffset } from './calendarData';
import { hexToRgba } from '../../utils/colorUtils';
import type { Task } from '../../types/domain';
import { effectiveColors } from '../../theme/customTheme';
import { useCustomThemeStore } from '../../theme/customThemeStore';
import { useResolvedTheme } from '../../theme/ThemeProvider';

interface Props {
  anchorOffset: number;
  now: Date;
  isMobile: boolean;
  onOpenTask: (id: string) => void;
  onShift: (days: number) => void;
  onToday: () => void;
}

const DAYS = 14;

function dayOf(iso: string | null, task: Task): number | null {
  const local = localDateTime(iso, task.isAllDay ? task.timezone ?? timezone : timezone);
  return local ? calendarOffset(new Date(`${local.slice(0, 10)}T12:00:00`)) : null;
}

/** Lightweight Gantt: tasks grouped by list on the left, 14 horizontal day columns on the right. */
export function TimelineGanttView({ anchorOffset, now, isMobile, onOpenTask, onShift, onToday }: Props) {
  const { t, locale } = useI18n();
  const themeMode = useResolvedTheme();
  const themeOverrides = useCustomThemeStore((state) => state.theme[themeMode]);
  const defaultColor = effectiveColors(themeMode, themeOverrides).accent;
  const tasks = useEntities('task');
  const projects = useEntities('project');
  const colWidth = isMobile ? 40 : 48;
  const labelWidth = isMobile ? 96 : 150;
  const days = useMemo(() => Array.from({ length: DAYS }, (_, index) => calendarDay(anchorOffset + index, now)), [anchorOffset, now, locale]);
  const last = anchorOffset + DAYS - 1;

  const groups = useMemo(() => {
    const byProject = new Map<string, { id: string; name: string; color: string; order: number; items: { task: Task; start: number; end: number }[] }>();
    for (const task of tasks) {
      if (task.status === 'abandoned') continue;
      const start = dayOf(task.startAt ?? task.dueAt, task);
      if (start === null) continue;
      const rawEnd = dayOf(task.endAt ?? task.dueAt ?? task.startAt, task);
      const end = rawEnd === null ? start : Math.max(start, rawEnd);
      if (end < anchorOffset || start > last) continue;
      const project = task.projectId ? projects.find((item) => item.id === task.projectId) : undefined;
      const key = project?.id ?? 'inbox';
      const group = byProject.get(key) ?? { id: key, name: project?.name ?? t('tasks.inbox'), color: project?.colorHex ?? defaultColor, order: project ? project.sortOrder + 1 : 0, items: [] };
      group.items.push({ task, start, end });
      byProject.set(key, group);
    }
    return [...byProject.values()]
      .sort((a, b) => a.order - b.order)
      .map((group) => ({ ...group, items: group.items.sort((a, b) => a.start - b.start || a.end - b.end) }));
  }, [tasks, projects, anchorOffset, last, defaultColor, t]);

  const gridLines = { backgroundImage: 'linear-gradient(to right, var(--border-hairline) 1px, transparent 1px)', backgroundSize: `${colWidth}px 100%` };
  const todayIndex = calendarOffset(now) - anchorOffset;

  return (
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden bg-[color:var(--surface)] ${isMobile ? 'border-t border-[color:var(--border-hairline)]' : 'rounded-2xl border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)]'}`}>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E6E7EB] px-3 py-2 dark:border-[#26272C]">
        <span className="min-w-0 truncate text-xs text-[color:var(--text-muted)]">{t('calendar.ganttRange')}</span>
        <div className="inline-flex shrink-0 items-center gap-1">
          <button type="button" aria-label={t('calendar.backWeek')} onClick={() => onShift(-7)} className="rounded-lg border border-[#E6E7EB] p-1.5 text-[color:var(--text-secondary)] transition-all hover:bg-[#FAFAFA] active:scale-[0.97] dark:border-[#26272C] dark:hover:bg-[#1D1E22]"><ChevronLeft className="h-3.5 w-3.5" /></button>
          <button type="button" onClick={onToday} className="whitespace-nowrap rounded-lg border border-[#E6E7EB] px-2.5 py-1 text-xs font-medium text-[color:var(--accent)] transition-all hover:border-[color:var(--accent)] active:scale-[0.97] dark:border-[#26272C] dark:text-[color:var(--accent)]">{t('calendar.today')}</button>
          <button type="button" aria-label={t('calendar.forwardWeek')} onClick={() => onShift(7)} className="rounded-lg border border-[#E6E7EB] p-1.5 text-[color:var(--text-secondary)] transition-all hover:bg-[#FAFAFA] active:scale-[0.97] dark:border-[#26272C] dark:hover:bg-[#1D1E22]"><ChevronRight className="h-3.5 w-3.5" /></button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <div style={{ width: labelWidth + colWidth * DAYS }}>
          <div className="sticky top-0 z-20 flex border-b border-[#E6E7EB] bg-[#FAFAFA] dark:border-[#26272C] dark:bg-[#121316]">
            <div className="sticky left-0 z-30 shrink-0 bg-[#FAFAFA] px-3 py-2 text-11 text-[color:var(--text-muted)] dark:bg-[#121316] dark:text-[color:var(--text-muted)]" style={{ width: labelWidth }}>{t('calendar.listOrTask')}</div>
            {days.map((day) => (
              <div key={day.dayIndex} className={`shrink-0 py-1.5 text-center ${day.isToday ? 'bg-[color:color-mix(in_srgb,var(--accent)_8%,transparent)]' : ''}`} style={{ width: colWidth }}>
                <div className="whitespace-nowrap text-10 text-[color:var(--text-muted)]">{day.weekday}</div>
                <div className={`text-xs font-semibold tabular-nums ${day.isToday ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-primary)]'}`}>{day.dateNum}</div>
              </div>
            ))}
          </div>
          {groups.length === 0 && <p className="px-4 py-10 text-center text-xs text-[color:var(--text-muted)]">{t('calendar.ganttEmpty')}</p>}
          {groups.map((group) => (
            <section key={group.id}>
              <div className="sticky left-0 flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-[color:var(--text-primary)]" style={{ width: labelWidth }}>
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: group.color }} />
                <span className="min-w-0 truncate">{group.name}</span>
              </div>
              {group.items.map(({ task, start, end }) => {
                const from = Math.max(start, anchorOffset);
                const to = Math.min(end, last);
                const completed = task.status === 'completed';
                return (
                  <div key={task.id} className="flex h-8 items-center">
                    <button type="button" onClick={() => onOpenTask(task.id)} className="sticky left-0 z-10 h-full shrink-0 truncate bg-[#FFFFFF] px-3 text-left text-xs text-[color:var(--text-secondary)] hover:text-[color:var(--accent)] dark:bg-[#17181B] dark:text-[color:var(--text-secondary)]" style={{ width: labelWidth }}>{task.title}</button>
                    <div className="relative h-full shrink-0" style={{ width: colWidth * DAYS, ...gridLines }}>
                      {todayIndex >= 0 && todayIndex < DAYS && <span aria-hidden="true" className="absolute inset-y-0 bg-[color:color-mix(in_srgb,var(--accent)_6%,transparent)]" style={{ left: todayIndex * colWidth, width: colWidth }} />}
                      <button type="button" onClick={() => onOpenTask(task.id)} title={task.title}
                        className={`absolute top-1.5 h-5 min-w-0 truncate rounded-md px-1.5 text-left text-10-5 font-medium leading-5 transition-all hover:brightness-95 ${completed ? 'opacity-50' : ''}`}
                        style={{ left: (from - anchorOffset) * colWidth + 2, width: (to - from + 1) * colWidth - 4, backgroundColor: hexToRgba(group.color, 0.22), borderLeft: `3px solid ${group.color}`, color: group.color }}>
                        {task.title}
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
