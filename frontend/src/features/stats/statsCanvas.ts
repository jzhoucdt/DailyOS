import { getLocale, t, type ResolvedLocale } from '../../i18n';
import { demoLocalKey } from '../../demo/demoMode';
import { zhCN } from '../../i18n/zh-CN';
import { enUS } from '../../i18n/en-US';
import type { CustomList, FocusLog, Habit, Task } from '../../types';
import type { HabitCheckin, StatsWidgetConfig, StatsWidgetType } from '../../types/domain';
import { dayKey, recentDays } from '../../utils/viewData';

export const STATS_CANVAS_KEY = demoLocalKey('dailyos-stats-canvas');

export const PALETTE = [
  { labelKey: 'views.stats.green', hex: '#2DBE60' }, { labelKey: 'views.stats.indigo', hex: '#5A4FD8' },
  { labelKey: 'views.stats.amber', hex: '#F59E0B' }, { labelKey: 'views.stats.coral', hex: '#E54D42' },
  { labelKey: 'views.stats.violet', hex: '#8B5CF6' },
] as const;

export const TYPE_LABEL = { heatmap: 'views.stats.heatmap', bar: 'views.stats.bar', donut: 'views.stats.donut', kpi: 'views.stats.kpi' } as const satisfies Record<StatsWidgetType, string>;

export const METRICS = {
  heatmap: [
    { key: 'focus_minutes', labelKey: 'views.stats.focusMinutes' }, { key: 'tasks_completed', labelKey: 'views.stats.completedTasks' },
    { key: 'task_completion_rate', labelKey: 'views.stats.taskCompletionRate' }, { key: 'habit_checkins', labelKey: 'views.stats.habitCheckins' },
  ],
  bar: [{ key: 'focus_minutes', labelKey: 'views.stats.focusMinutes' }, { key: 'tasks_completed', labelKey: 'views.stats.completedTasks' }, { key: 'habit_checkins', labelKey: 'views.stats.habitCheckins' }],
  donut: [{ key: 'task_completion_rate', labelKey: 'views.stats.taskCompletionRate' }, { key: 'tasks_by_project', labelKey: 'views.stats.tasksByList' }, { key: 'focus_by_project', labelKey: 'views.stats.focusByList' }],
  kpi: [
    { key: 'focus_week', labelKey: 'views.stats.focusThisWeek' }, { key: 'tasks_done', labelKey: 'views.stats.completedTasks' },
    { key: 'habits_today', labelKey: 'views.stats.habitsToday' }, { key: 'habit_streak', labelKey: 'views.stats.longestStreak' },
  ],
} as const satisfies Record<StatsWidgetType, readonly { key: string; labelKey: string }[]>;

const metricLabelKey = (type: StatsWidgetType, key: string) => METRICS[type].find((m) => m.key === key)?.labelKey;
export const metricLabel = (type: StatsWidgetType, key: string) => {
  const label = metricLabelKey(type, key);
  return label ? t(label) : key;
};

const defaultTitles = {
  'kpi-focus': 'views.stats.weeklyFocusTotal',
  'kpi-tasks': 'views.stats.completedTasks',
  'kpi-habits': 'views.stats.habitsToday',
  'bar-focus': 'views.stats.dailyFocusTime',
  'donut-tasks': 'views.stats.taskCompletionRate',
  'heat-habits': 'views.stats.defaultHeatmap',
} as const;

export const defaultCanvas = (): StatsWidgetConfig[] => [
  { id: 'kpi-focus', type: 'kpi', title: zhCN[defaultTitles['kpi-focus']], metric: 'focus_week', color: '#5A4FD8', span: 1 },
  { id: 'kpi-tasks', type: 'kpi', title: zhCN[defaultTitles['kpi-tasks']], metric: 'tasks_done', color: '#F59E0B', span: 1 },
  { id: 'kpi-habits', type: 'kpi', title: zhCN[defaultTitles['kpi-habits']], metric: 'habits_today', color: '#2DBE60', span: 1 },
  { id: 'bar-focus', type: 'bar', title: zhCN[defaultTitles['bar-focus']], metric: 'focus_minutes', color: '#5A4FD8', range: 7, span: 2 },
  { id: 'donut-tasks', type: 'donut', title: zhCN[defaultTitles['donut-tasks']], metric: 'task_completion_rate', color: '#5A4FD8', span: 1 },
  { id: 'heat-habits', type: 'heatmap', title: zhCN[defaultTitles['heat-habits']], metric: 'habit_checkins', color: '#2DBE60', span: 2 },
];

// Store automatic titles in the legacy form so older clients continue to display them.
export function automaticWidgetTitle(widget: Pick<StatsWidgetConfig, 'id' | 'type' | 'metric'>, locale: ResolvedLocale = 'zh-CN'): string {
  const dictionary = locale === 'zh-CN' ? zhCN : enUS;
  const defaultKey = Object.hasOwn(defaultTitles, widget.id) ? defaultTitles[widget.id as keyof typeof defaultTitles] : undefined;
  if (defaultKey) return dictionary[defaultKey];
  const key = metricLabelKey(widget.type, widget.metric);
  return `${dictionary[TYPE_LABEL[widget.type]]} · ${key ? dictionary[key] : widget.metric}`;
}

export function hasAutomaticWidgetTitle(widget: StatsWidgetConfig): boolean {
  return widget.title === automaticWidgetTitle(widget);
}

export function widgetTitle(widget: StatsWidgetConfig): string {
  return hasAutomaticWidgetTitle(widget) ? automaticWidgetTitle(widget, getLocale()) : widget.title;
}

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
    if (!Object.hasOwn(METRICS, type) || typeof w.id !== 'string' || seen.has(w.id)) continue;
    const metric = METRICS[type].some((m) => m.key === w.metric) ? String(w.metric) : METRICS[type][0]!.key;
    seen.add(w.id);
    out.push({
      id: w.id, type, metric, title: typeof w.title === 'string' && w.title.trim() ? w.title.slice(0, 40) : automaticWidgetTitle({ id: w.id, type, metric }),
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
  const id = `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const metric = METRICS[type][0].key;
  return {
    id, type, metric, title: automaticWidgetTitle({ id, type, metric }),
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
    return [{ label: t('views.common.completed'), value: done, color: widget.color }, { label: t('views.stats.incomplete'), value: live.length - done, color: '' }];
  }
  const lists = [...ctx.customLists, { id: 'inbox', name: t('views.stats.inbox'), color: '#7C8AA5', description: '' }];
  const listOf = new Map(ctx.tasks.map((t) => [t.id, t.listId]));
  const totals = new Map<string, number>();
  if (widget.metric === 'tasks_by_project') for (const t of live) totals.set(t.listId, (totals.get(t.listId) ?? 0) + 1);
  else for (const log of ctx.focusLogs) { const id = (log.taskId && listOf.get(log.taskId)) || 'free'; totals.set(id, (totals.get(id) ?? 0) + log.durationMinutes); }
  return [...totals].map(([id, value]) => {
    const list = lists.find((l) => l.id === id);
    return { label: list?.name ?? t('views.focus.freeFocus'), value: Math.round(value), color: list?.color ?? widget.color };
  }).filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
}

export function kpiValue(metric: string, ctx: StatsContext): { value: string; unit: string } {
  if (metric === 'focus_week') return { value: (dailyValues('focus_minutes', recentDays(ctx.now, 7), ctx).reduce((a, b) => a + b, 0) / 60).toFixed(1), unit: t('views.common.hours') };
  if (metric === 'tasks_done') { const live = ctx.tasks.filter((t) => t.status !== 'abandoned'); return { value: String(live.filter((t) => t.completed).length), unit: t('views.stats.fractionTotal', { count: live.length }) }; }
  if (metric === 'habits_today') return { value: String(ctx.habits.filter((h) => h.completedToday).length), unit: t('views.stats.fractionTotal', { count: ctx.habits.length }) };
  return { value: String(Math.max(0, ...ctx.habits.map((h) => h.streak))), unit: t('views.common.days') };
}
