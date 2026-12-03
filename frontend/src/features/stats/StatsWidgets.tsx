import { formatDate, t, useI18n } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import type { StatsWidgetConfig } from '../../types/domain';
import { dayKey, formatDay, recentDays } from '../../utils/viewData';
import { dailyValues, donutSegments, kpiValue, metricLabel, type StatsContext } from './statsCanvas';

interface Props { widget: StatsWidgetConfig; ctx: StatsContext }

const muted = 'text-[color:var(--text-muted)]';
const unitOf = (metric: string) => (metric === 'focus_minutes' ? t('views.common.minutes') : metric === 'task_completion_rate' ? '%' : t('views.common.items'));

export function KpiWidget({ widget, ctx }: Props) {
  useI18n();
  const { value, unit } = kpiValue(widget.metric, ctx);
  return (
    <div className="text-3xl font-semibold tabular-nums mt-2" style={{ color: widget.color }}>
      {value}<span className={`text-xs font-normal ml-1 ${muted}`}>{unit}</span>
    </div>
  );
}

export function BarWidget({ widget, ctx }: Props) {
  const { t } = useI18n();
  const [hovered, setHovered] = useState<number | null>(null);
  const range = widget.range ?? 7;
  const days = recentDays(ctx.now, range);
  const values = dailyValues(widget.metric, days, ctx);
  const max = Math.max(...values, 1);
  const unit = unitOf(widget.metric);
  const hotDay = hovered === null ? undefined : days[hovered];
  return (
    <div>
      <div className={`h-5 text-xs tabular-nums ${muted}`}>
        {hotDay ? `${formatDay(hotDay)} · ${values[hovered!]} ${unit}` : `${metricLabel('bar', widget.metric)} · ${t('views.stats.hoverForDetails')}`}
      </div>
      <div className="h-44 flex items-end gap-1.5 border-b border-[color:var(--border-hairline)]">
        {values.map((value, index) => (
          <div key={dayKey(days[index]!)} onMouseEnter={() => setHovered(index)} onMouseLeave={() => setHovered(null)}
            className="flex-1 h-full flex items-end cursor-pointer">
            <div className="w-full rounded-t-lg transition-all duration-300"
              style={{ height: `${Math.max(4, Math.round((value / max) * 100))}%`, backgroundColor: widget.color, opacity: hovered === index || index === values.length - 1 ? 1 : 0.4 }} />
          </div>
        ))}
      </div>
      <div className="flex gap-1.5 pt-1.5">
        {days.map((date) => (
          <div key={dayKey(date)} className={`flex-1 text-center text-10 ${muted}`}>
            {range > 7 ? date.getDate() : formatDate(date, { weekday: 'short' })}
          </div>
        ))}
      </div>
    </div>
  );
}

const R = 52;
const C = 2 * Math.PI * R;

export function DonutWidget({ widget, ctx }: Props) {
  const { t } = useI18n();
  const segments = donutSegments(widget, ctx);
  const total = segments.reduce((sum, seg) => sum + seg.value, 0);
  const isRate = widget.metric === 'task_completion_rate';
  const pct = total ? Math.round((segments[0]!.value / total) * 100) : 0;
  let offset = 0;
  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative w-32 h-32 flex items-center justify-center">
        <svg width="128" height="128" className="-rotate-90" aria-hidden="true">
          <circle cx="64" cy="64" r={R} fill="none" strokeWidth="9" className="stroke-[color:var(--border-hairline)]" />
          {total > 0 && segments.filter((seg) => seg.color).map((seg) => {
            const length = (seg.value / total) * C;
            const arc = <circle key={seg.label} cx="64" cy="64" r={R} fill="none" stroke={seg.color} strokeWidth="9" strokeDasharray={`${length} ${C - length}`} strokeDashoffset={-offset} />;
            offset += length;
            return arc;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tabular-nums text-[color:var(--text-primary)]">{isRate ? `${pct}%` : total}</span>
          <span className={`text-11 ${muted}`}>{isRate ? t('views.stats.overallRate') : unitOf(widget.metric === 'focus_by_project' ? 'focus_minutes' : '')}</span>
        </div>
      </div>
      <div className="w-full space-y-2 pt-3 border-t border-[color:var(--border-hairline)]">
        {total === 0 ? <p className={`text-xs text-center ${muted}`}>{t('views.stats.noData')}</p> : segments.map((seg) => (
          <div key={seg.label} className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-[color:var(--text-secondary)]">
              <span className="w-2 h-2 rounded-full bg-[#DCD8CE] dark:bg-[#33353B]" style={seg.color ? { backgroundColor: seg.color } : undefined} />{seg.label}
            </span>
            <span className="tabular-nums text-[color:var(--text-primary)]">{seg.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const HEAT_CELL = 14;
const HEAT_GAP = 4;

export function HeatmapWidget({ widget, ctx }: Props) {
  const { t } = useI18n();
  const [hot, setHot] = useState<{ date: Date; value: number } | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    setContainerWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width) setContainerWidth(width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const weeks = containerWidth > 0
    ? Math.max(6, Math.min(52, Math.floor((containerWidth + HEAT_GAP) / (HEAT_CELL + HEAT_GAP))))
    : 16;
  const days = recentDays(ctx.now, weeks * 7);
  const values = dailyValues(widget.metric, days, ctx);
  const max = widget.metric === 'task_completion_rate' ? 100 : Math.max(...values, 1);
  const unit = unitOf(widget.metric);
  const opacities = [0.3, 0.5, 0.75, 1];
  return (
    <div>
      <div className={`h-5 flex items-center justify-between gap-2 text-xs tabular-nums ${muted}`}>
        <span className="truncate">{hot ? `${formatDay(hot.date)} · ${hot.value} ${unit}` : metricLabel('heatmap', widget.metric)}</span>
        <span className="shrink-0 text-11 opacity-80">{t('views.stats.lastWeeks', { count: weeks })}</span>
      </div>
      <div ref={wrapRef} className="w-full pb-1">
        <div className="grid grid-flow-col grid-rows-7 gap-[calc(4*var(--u))] w-max">
          {days.map((date, index) => {
            const value = values[index]!;
            const level = value <= 0 ? 0 : Math.min(4, Math.ceil((value / max) * 4));
            const label = formatDay(date);
            return (
              <div key={dayKey(date)} title={t('views.stats.heatTooltip', { date: label, value, unit })}
                onMouseEnter={() => setHot({ date, value })} onMouseLeave={() => setHot(null)}
                className={`w-[calc(14*var(--u))] h-[calc(14*var(--u))] rounded-[calc(3*var(--u))] cursor-pointer transition-transform hover:scale-110 ${level === 0 ? 'bg-[#F0EEE8] dark:bg-[#2A2926]' : ''}`}
                style={level ? { backgroundColor: widget.color, opacity: opacities[level - 1] } : undefined} />
            );
          })}
        </div>
      </div>
      <div className={`flex items-center justify-end gap-1.5 pt-2 text-11 ${muted}`}>
        <span>{t('views.stats.less')}</span>
        <span className="w-3 h-3 rounded-[calc(4*var(--u))] bg-[#F0EEE8] dark:bg-[#2A2926]" />
        {opacities.map((opacity) => <span key={opacity} className="w-3 h-3 rounded-[calc(4*var(--u))]" style={{ backgroundColor: widget.color, opacity }} />)}
        <span>{t('views.stats.more')}</span>
      </div>
    </div>
  );
}
