import { t, useI18n } from '../../i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Ban, Check, ChevronDown } from 'lucide-react';
import { calendarDay, calendarOffset, type CalendarBlock } from './calendarData';
import { clockTime } from './timeline';
import { ghostChipText, layoutGhostDay } from './abandonedGhosts';
import { getBlockTextColors } from '../../utils/colorUtils';

interface Props {
  byDay: Map<number, CalendarBlock[]>;
  /** 已放弃任务的展示集：原位夹在议程中，同一套幽灵样式；不参与折叠占用/车道。 */
  abandonedByDay: Map<number, CalendarBlock[]>;
  now: Date;
  isDark: boolean;
  isMobile: boolean;
  opacityFor: (opacity: number) => number;
  onOpenTask: (id: string) => void;
  onRestoreTask: (id: string) => void;
}

type AgendaRow = { block: CalendarBlock; ghost: boolean };

const timeLabel = (block: CalendarBlock) => (block.allDay ? t('calendar.allDay') : `${clockTime(block.range.start)}–${clockTime(block.range.end)}`);

/** Chronological agenda: the past 7 days through the next 30, grouped by date with a timeline rail. */
export function AgendaView({ byDay, abandonedByDay, now, isDark, isMobile, opacityFor, onOpenTask, onRestoreTask }: Props) {
  const { t, locale } = useI18n();
  const todayOffset = calendarOffset(now);
  const todayAnchor = useRef<HTMLElement>(null);
  const [openChips, setOpenChips] = useState<ReadonlySet<number>>(() => new Set());
  const days = useMemo(() => {
    const out: { day: ReturnType<typeof calendarDay>; rows: AgendaRow[]; chip: CalendarBlock[]; inPlaceCount: number }[] = [];
    for (let i = -7; i <= 30; i++) {
      const day = calendarDay(todayOffset + i, now);
      const ghosts = layoutGhostDay(abandonedByDay.get(day.dayIndex) ?? [], [], false);
      const rows: AgendaRow[] = [
        ...(byDay.get(day.dayIndex) ?? []).map((block) => ({ block, ghost: false })),
        ...ghosts.inPlace.map((block) => ({ block, ghost: true })),
      ].sort((a, b) => Number(b.block.allDay) - Number(a.block.allDay) || a.block.range.start - b.block.range.start);
      if (rows.length || ghosts.chip.length || i === 0) out.push({ day, rows, chip: ghosts.chip, inPlaceCount: ghosts.inPlace.length });
    }
    return out;
  }, [byDay, abandonedByDay, now, todayOffset, locale]);

  useEffect(() => {
    todayAnchor.current?.scrollIntoView({ block: 'start' });
  }, []);

  const toggleChip = (dayIndex: number) => setOpenChips((current) => {
    const next = new Set(current);
    if (!next.delete(dayIndex)) next.add(dayIndex);
    return next;
  });

  const renderGhost = (block: CalendarBlock) => (
    <div key={`g-${block.task.id}-${block.range.start}`} className="flex w-full min-w-0 items-center gap-1.5">
      <button type="button" onClick={() => onOpenTask(block.task.id)}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-dashed border-[#D6D9DE] bg-transparent px-3 py-2 text-left transition-colors hover:bg-[#F5F6F7] dark:border-[#3A3D44] dark:hover:bg-[#2A2926]"
        style={{ borderLeftStyle: 'solid', borderLeftWidth: 2, borderLeftColor: block.color }}>
        <span className="shrink-0 whitespace-nowrap text-11-5 font-medium tabular-nums text-[#A8ADB5] dark:text-[color:var(--text-muted)]">{timeLabel(block)}</span>
        <Ban className="h-3 w-3 shrink-0 text-[#A8ADB5] dark:text-[color:var(--text-muted)]" aria-label={t('tasks.abandoned')} />
        <span className="min-w-0 flex-1 truncate text-13-5 font-medium text-[color:var(--text-muted)] line-through dark:text-[#7A808A]">{block.task.title}</span>
      </button>
      <button type="button" onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => { event.stopPropagation(); onRestoreTask(block.task.id); }}
        className="shrink-0 whitespace-nowrap rounded-lg border border-[#E6E7EB] px-2 py-1.5 text-xs font-medium text-[color:var(--accent)] transition-all hover:border-[color:var(--accent)] active:scale-[0.97] dark:border-[#26272C] dark:text-[color:var(--accent)]">{t('tasks.restore')}</button>
    </div>
  );

  return (
    <div className={`relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[color:var(--surface)] ${isMobile ? 'border-t border-[color:var(--border-hairline)]' : 'rounded-2xl border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)]'}`}>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E6E7EB] px-4 py-2 dark:border-[#26272C]">
        <span className="min-w-0 truncate text-xs text-[color:var(--text-muted)]">{t('calendar.agendaRange')}</span>
        <button type="button" onClick={() => todayAnchor.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })}
          className="shrink-0 whitespace-nowrap rounded-lg border border-[#E6E7EB] px-2.5 py-1 text-xs font-medium text-[color:var(--accent)] transition-all hover:border-[color:var(--accent)] active:scale-[0.97] dark:border-[#26272C] dark:text-[color:var(--accent)]">{t('calendar.today')}</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {days.map(({ day, rows, chip, inPlaceCount }) => (
          <section key={day.dayIndex} ref={day.isToday ? todayAnchor : undefined} className="flex gap-3 scroll-mt-1">
            <div className="w-12 shrink-0 pt-2 text-right">
              <div className={`text-17 font-semibold leading-none tabular-nums ${day.isToday ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-primary)]'}`}>{day.dateNum}</div>
              <div className={`mt-1 whitespace-nowrap text-11 ${day.isToday ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-muted)]'}`}>{day.weekday}</div>
            </div>
            <div className="relative flex w-3 shrink-0 flex-col items-center pt-3">
              <span className={`z-10 size-2.5 rounded-full border-2 bg-[color:var(--surface)] ${day.isToday ? 'border-[color:var(--accent)]' : 'border-[#D6D9DE] dark:border-[#3A3D44]'}`} />
              <span className="w-px flex-1 bg-[color:var(--border-hairline)]" />
            </div>
            <div className="min-w-0 flex-1 space-y-1.5 pb-5 pt-1">
              {rows.length === 0 && chip.length === 0 ? (
                <p className="py-1.5 text-xs text-[color:var(--text-muted)]">{t('calendar.agendaEmpty')}</p>
              ) : rows.map(({ block, ghost }) => {
                if (ghost) return renderGhost(block);
                const colors = getBlockTextColors(block.color, opacityFor(block.opacity), isDark);
                const completed = block.task.status === 'completed';
                return (
                  <button key={`${block.task.id}-${block.range.start}`} type="button" onClick={() => onOpenTask(block.task.id)}
                    className={`flex w-full min-w-0 items-center gap-2 rounded-xl border border-l-[3px] px-3 py-2 text-left transition-all hover:brightness-[0.98] ${completed ? 'opacity-55' : ''}`}
                    style={{ backgroundColor: colors.background, borderColor: colors.border, borderLeftColor: colors.accent }}>
                    <span className="shrink-0 whitespace-nowrap text-11-5 font-medium tabular-nums" style={{ color: colors.secondary }}>
                      {timeLabel(block)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-13-5 font-semibold" style={{ color: colors.primary }}>
                      {completed && <Check className="mr-1 inline-block h-3 w-3" aria-label={t('tasks.completed')} />}{block.task.title}
                    </span>
                  </button>
                );
              })}
              {chip.length > 0 && (
                <div className="space-y-1.5">
                  <button type="button" aria-expanded={openChips.has(day.dayIndex)} onClick={() => toggleChip(day.dayIndex)}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#D6D9DE] px-2.5 py-1 text-xs text-[color:var(--text-muted)] transition-colors hover:border-[color:var(--accent)] hover:text-[color:var(--accent)] dark:border-[#3A3D44] dark:text-[#7A808A] dark:hover:text-[color:var(--accent)]">
                    <Ban className="h-3 w-3" aria-hidden="true" />
                    {ghostChipText(chip.length, inPlaceCount)}
                    <ChevronDown className={`h-3 w-3 transition-transform ${openChips.has(day.dayIndex) ? 'rotate-180' : ''}`} />
                  </button>
                  {openChips.has(day.dayIndex) && chip.map(renderGhost)}
                </div>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
