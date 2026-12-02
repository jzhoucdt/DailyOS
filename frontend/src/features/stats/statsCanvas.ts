import type { CustomList, FocusLog, Habit, Task } from '../../types';
import type { HabitCheckin, StatsWidgetConfig, StatsWidgetType } from '../../types/domain';
import { dayKey, recentDays } from '../../utils/viewData';

export const STATS_CANVAS_KEY = 'dailyos-stats-canvas';

export const PALETTE = [
  { name: '清新绿', hex: '#2DBE60' }, { name: '靛紫', hex: '#5A4FD8' }, { name: '活力琥珀', hex: '#F59E0B' },
  { name: '珊瑚红', hex: '#E54D42' }, { name: '柔紫', hex: '#8B5CF6' },
] as const;

export const TYPE_LABEL: Record<StatsWidgetType, string> = { heatmap: '热力图', bar: '趋势柱状图', donut: '环形占比图', kpi: '核心指标卡' };

export const METRICS: Record<StatsWidgetType, { key: string; label: string }[]> = {
  heatmap: [
    { key: 'focus_minutes', label: '专注时长' }, { key: 'tasks_completed', label: '任务完成数' },
    { key: 'task_completion_rate', label: '任务完成率' }, { key: 'habit_checkins', label: '习惯打卡数' },
  ],
  bar: [{ key: 'focus_minutes', label: '专注时长' }, { key: 'tasks_completed', label: '任务完成数' }, { key: 'habit_checkins', label: '习惯打卡数' }],
  donut: [{ key: 'task_completion_rate', label: '任务完成率' }, { key: 'tasks_by_project', label: '任务按清单' }, { key: 'focus_by_project', label: '专注按清单' }],
  kpi: [
    { key: 'focus_week', label: '本周专注' }, { key: 'tasks_done', label: '任务完成数' },
    { key: 'habits_today', label: '今日习惯打卡' }, { key: 'habit_streak', label: '最长习惯连续' },
  ],
};

export const metricLabel = (type: StatsWidgetType, key: string) => METRICS[type].find((m) => m.key === key)?.label ?? key;

export const defaultCanvas = (): StatsWidgetConfig[] => [
  { id: 'kpi-focus', type: 'kpi', title: '本周专注总时长', metric: 'focus_week', color: '#5A4FD8', span: 1 },
  { id: 'kpi-tasks', type: 'kpi', title: '任务完成数', metric: 'tasks_done', color: '#F59E0B', span: 1 },
  { id: 'kpi-habits', type: 'kpi', title: '今日习惯打卡', metric: 'habits_today', color: '#2DBE60', span: 1 },
  { id: 'bar-focus', type: 'bar', title: '每日专注时长', metric: 'focus_minutes', color: '#5A4FD8', range: 7, span: 2 },
  { id: 'donut-tasks', type: 'donut', title: '任务完成率', metric: 'task_completion_rate', color: '#5A4FD8', span: 1 },
  { id: 'heat-habits', type: 'heatmap', title: '习惯打卡热力图 · 近 12 周', metric: 'habit_checkins', color: '#2DBE60', span: 2 },
];

const isHex = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);

/** Validates untrusted JSON (localStorage / synced prefs). Returns undefined when unusable. */
export function normalizeCanvas(raw: unknown): StatsWidgetConfig[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: StatsWidgetConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const w = item as Record<string, unknown>;
    const type = w.type as StatsWidgetType;
    if (!(type in METRICS) || typeof w.id !== 'string' || seen.has(w.id)) continue;
    const metric = METRICS[type].some((m) => m.key === w.metric) ? String(w.metric) : METRICS[type][0]!.key;
    seen.add(w.id);
    out.push({
      id: w.id, type, metric, title: typeof w.title === 'string' && w.title.trim() ? w.title.slice(0, 40) : metricLabel(type, metric),
      color: isHex(w.color) ? w.color : PALETTE[0].hex, span: w.span === 2 ? 2 : 1, ...(type === 'bar' ? { range: w.range === 14 ? 14 : 7 } : {}),
    });
  }
  return out;
}

export function loadLocalCanvas(): StatsWidgetConfig[] | undefined {
  try { return normalizeCanvas(JSON.parse(globalThis.localStorage?.getItem(STATS_CANVAS_KEY) ?? 'null')); } catch { return undefined; }
}

export function saveLocalCanvas(canvas: StatsWidgetConfig[]): void {
  try { globalThis.localStorage?.setItem(STATS_CANVAS_KEY, JSON.stringify(canvas)); } catch { /* synced prefs still hold it */ }
}

export function newWidget(type: StatsWidgetType): StatsWidgetConfig {
  const metric = METRICS[type][0]!.key;
  return {
    id: `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, type, metric, title: `${TYPE_LABEL[type]} · ${metricLabel(type, metric)}`,
    color: PALETTE[0].hex, span: type === 'kpi' || type === 'donut' ? 1 : 2, ...(type === 'bar' ? { range: 7 as const } : {}),
  };
}

export interface StatsContext {
  tasks: Task[]; habits: Habit[]; focusLogs: FocusLog[]; customLists: CustomList[]; checkins: HabitCheckin[]; now: Date;
}

/** One value per day for a daily metric (rate is 0..100). */
export function dailyValues(metric: string, days: Date[], ctx: StatsContext): number[] {
  const keys = days.map(dayKey);
  const by = new Map<string, number>(keys.map((k) => [k, 0]));
  const add = (k: string, n: number) => { if (by.has(k)) by.set(k, (by.get(k) ?? 0) + n); };
  if (metric === 'focus_minutes') for (const log of ctx.focusLogs) add(dayKey(new Date(log.timestamp)), log.durationMinutes);
  else if (metric === 'habit_checkins') {
    const seen = new Set<string>();
    for (const row of ctx.checkins) if (row.count > 0 && !seen.has(row.habitId + row.checkinDate)) { seen.add(row.habitId + row.checkinDate); add(row.checkinDate, 1); }
  } else {
    const live = ctx.tasks.filter((t) => t.status !== 'abandoned');
    for (const t of live) {
      if (metric === 'tasks_completed' && t.completed) add(t.dueDate, 1);
      if (metric === 'task_completion_rate') add(t.dueDate, 1);
    }
    if (metric === 'task_completion_rate') {
      return keys.map((k) => { const total = by.get(k) ?? 0; const done = live.filter((t) => t.dueDate === k && t.completed).length; return total ? Math.round((done / total) * 100) : 0; });
    }
  }
  return keys.map((k) => Math.round(by.get(k) ?? 0));
}

export const heatmapDays = (now: Date) => recentDays(now, 84);

export interface Segment { label: string; value: number; color: string }

export function donutSegments(widget: StatsWidgetConfig, ctx: StatsContext): Segment[] {
  const live = ctx.tasks.filter((t) => t.status !== 'abandoned');
  if (widget.metric === 'task_completion_rate') {
    const done = live.filter((t) => t.completed).length;
    return [{ label: '已完成', value: done, color: widget.color }, { label: '未完成', value: live.length - done, color: '' }];
  }
  const lists = [...ctx.customLists, { id: 'inbox', name: '收集箱', color: '#7C8AA5', description: '' }];
  const listOf = new Map(ctx.tasks.map((t) => [t.id, t.listId]));
  const totals = new Map<string, number>();
  if (widget.metric === 'tasks_by_project') for (const t of live) totals.set(t.listId, (totals.get(t.listId) ?? 0) + 1);
  else for (const log of ctx.focusLogs) { const id = (log.taskId && listOf.get(log.taskId)) || 'free'; totals.set(id, (totals.get(id) ?? 0) + log.durationMinutes); }
  return [...totals].map(([id, value]) => {
    const list = lists.find((l) => l.id === id);
    return { label: list?.name ?? '自由专注', value: Math.round(value), color: list?.color ?? widget.color };
  }).filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
}

export function kpiValue(metric: string, ctx: StatsContext): { value: string; unit: string } {
  if (metric === 'focus_week') return { value: (dailyValues('focus_minutes', recentDays(ctx.now, 7), ctx).reduce((a, b) => a + b, 0) / 60).toFixed(1), unit: '小时' };
  if (metric === 'tasks_done') { const live = ctx.tasks.filter((t) => t.status !== 'abandoned'); return { value: String(live.filter((t) => t.completed).length), unit: `/ ${live.length} 项` }; }
  if (metric === 'habits_today') return { value: String(ctx.habits.filter((h) => h.completedToday).length), unit: `/ ${ctx.habits.length} 项` };
  return { value: String(Math.max(0, ...ctx.habits.map((h) => h.streak))), unit: '天' };
}
