import type { JsonObject } from '../../types/domain';

export type HabitScheduleType = 'daily' | 'weekdays' | 'weekends' | 'custom_days' | 'weekly_count' | 'interval';
export type HabitSection = '上午' | '下午' | '晚上' | '其他';

export interface HabitSchedule {
  type: HabitScheduleType;
  /** ISO weekdays, 1 = Monday ... 7 = Sunday (custom_days only). */
  days: number[];
  /** Days per week, 1..6 (weekly_count only). */
  weeklyDays: number;
  /** Every N days, 2..30 (interval only). */
  intervalDays: number;
  /** First day the habit applies (YYYY-MM-DD); empty = no anchor. */
  startDate: string;
  /** Streak length in days counted from startDate; 0 = forever. */
  durationDays: number;
  section: HabitSection;
  showInToday: boolean;
}

export const defaultSchedule: HabitSchedule = {
  type: 'daily', days: [], weeklyDays: 3, intervalDays: 2, startDate: '', durationDays: 0, section: '其他', showInToday: true,
};

export const SCHEDULE_OPTIONS: { type: HabitScheduleType; label: string }[] = [
  { type: 'daily', label: '每天' },
  { type: 'weekdays', label: '工作日（周一至周五）' },
  { type: 'weekends', label: '周末（周六、周日）' },
  { type: 'custom_days', label: '自定义星期' },
  { type: 'weekly_count', label: '每周 N 天' },
  { type: 'interval', label: '每 N 天一次' },
];

export const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;
export const SECTIONS: readonly HabitSection[] = ['上午', '下午', '晚上', '其他'];
export const DURATION_OPTIONS: { days: number; label: string }[] = [
  { days: 0, label: '永远' }, { days: 7, label: '7天' }, { days: 21, label: '21天' },
  { days: 30, label: '30天' }, { days: 100, label: '100天' }, { days: 365, label: '365天' },
];

const SCHEDULE_TYPES: HabitScheduleType[] = ['daily', 'weekdays', 'weekends', 'custom_days', 'weekly_count', 'interval'];
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** ISO weekday of a date: 1 = Monday ... 7 = Sunday. */
export const isoWeekday = (date: Date): number => ((date.getDay() + 6) % 7) + 1;

const pad = (n: number) => String(n).padStart(2, '0');
/** Local calendar date as YYYY-MM-DD. */
export const toDateKey = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

function dayNumber(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) / DAY_MS);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? Math.round(value) : Number.NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/**
 * Reads the schedule out of a synced habit's `frequency` JSON. Legacy habits
 * (`{ type: 'daily' | 'weekly', category }`) map to every-day scheduling and
 * every new field falls back to a neutral default.
 */
export function parseSchedule(frequency: JsonObject | null | undefined): HabitSchedule {
  const raw = frequency ?? {};
  const kind = raw.schedule;
  const type = SCHEDULE_TYPES.find((item) => item === kind) ?? 'daily';
  const days = Array.isArray(raw.days)
    ? [...new Set(raw.days.filter((d): d is number => typeof d === 'number' && d >= 1 && d <= 7))].sort((a, b) => a - b)
    : [];
  return {
    type,
    days,
    weeklyDays: clampInt(raw.weeklyDays, 1, 6, defaultSchedule.weeklyDays),
    intervalDays: clampInt(raw.intervalDays, 2, 30, defaultSchedule.intervalDays),
    startDate: typeof raw.startDate === 'string' && DATE_KEY.test(raw.startDate) ? raw.startDate : '',
    durationDays: clampInt(raw.durationDays, 0, 3650, 0),
    section: SECTIONS.find((item) => item === raw.section) ?? defaultSchedule.section,
    showInToday: raw.showInToday !== false,
  };
}

/**
 * Writes the schedule beside the legacy fields. `type` stays `daily`/`weekly`
 * so older clients and the existing streak logic keep working unchanged.
 */
export function encodeSchedule(schedule: HabitSchedule, previous: JsonObject | null | undefined, category?: string): JsonObject {
  const base: JsonObject = { ...(previous ?? {}) };
  base.type = 'daily';
  base.schedule = schedule.type;
  base.showInToday = schedule.showInToday;
  base.section = schedule.section;
  if (schedule.type === 'custom_days') base.days = schedule.days; else delete base.days;
  if (schedule.type === 'weekly_count') base.weeklyDays = schedule.weeklyDays; else delete base.weeklyDays;
  if (schedule.type === 'interval') base.intervalDays = schedule.intervalDays; else delete base.intervalDays;
  if (schedule.startDate) base.startDate = schedule.startDate; else delete base.startDate;
  if (schedule.durationDays > 0) base.durationDays = schedule.durationDays; else delete base.durationDays;
  if (category) base.category = category;
  return base;
}

/** Whether the habit should appear on `date`. weekly_count habits are always available. */
export function isScheduledOn(schedule: HabitSchedule, date: Date): boolean {
  const key = toDateKey(date);
  const offset = schedule.startDate ? dayNumber(key) - dayNumber(schedule.startDate) : 0;
  if (schedule.startDate) {
    if (offset < 0) return false;
    if (schedule.durationDays > 0 && offset >= schedule.durationDays) return false;
  }
  const weekday = isoWeekday(date);
  switch (schedule.type) {
    case 'weekdays': return weekday <= 5;
    case 'weekends': return weekday >= 6;
    case 'custom_days': return schedule.days.includes(weekday);
    case 'interval': return !schedule.startDate || offset % schedule.intervalDays === 0;
    default: return true;
  }
}

export function formatSchedule(schedule: HabitSchedule, targetCount = 1): string {
  const base = schedule.type === 'daily' ? '每天'
    : schedule.type === 'weekdays' ? '工作日'
    : schedule.type === 'weekends' ? '周末'
    : schedule.type === 'weekly_count' ? `每周 ${schedule.weeklyDays} 天`
    : schedule.type === 'interval' ? `每 ${schedule.intervalDays} 天`
    : schedule.days.length ? `每周${schedule.days.map((d) => WEEKDAY_LABELS[d - 1]).join('、')}` : '自定义星期';
  return targetCount > 1 ? `${base} · 每天 ${targetCount} 次` : base;
}
