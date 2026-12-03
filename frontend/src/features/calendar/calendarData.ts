import { useMemo } from 'react';
import type { ResolvedLocale } from '../../i18n';
import { useEntities, usePreferences } from '../../runtime';
import { generateYearCalendar, getDayMeta as referenceDayMeta } from '../../utils/calendarLayout';
import { localDateTime, timezone } from '../tasks/taskData';
import { splitDaySegments } from './timeline';
import { NEUTRAL_TASK_COLOR, resolveTagColor } from '../../utils/colorUtils';
import type { Project, Tag, Task, UserPreferences } from '../../types/domain';
import type { TimelineTask } from './useTimelineInteraction';
import { effectiveColors } from '../../theme/customTheme';
import { useCustomThemeStore } from '../../theme/customThemeStore';
import { useResolvedTheme } from '../../theme/ThemeProvider';

const anchor = Date.UTC(2026, 10, 30);
const dayMs = 86_400_000;
const defaultColor = '#5A4FD8';
const priorityColors = ['#A9ADB6', '#5E8BC7', '#F59E0B', '#E54D42'];

/** Theme-driven colours for calendar blocks; hex is required because block surfaces are derived with alpha maths. */
export interface CalendarPalette {
  accent: string;
  priority: readonly string[];
}

const factoryPalette: CalendarPalette = { accent: defaultColor, priority: priorityColors };
const lunarDays = '初一 初二 初三 初四 初五 初六 初七 初八 初九 初十 十一 十二 十三 十四 十五 十六 十七 十八 十九 二十 廿一 廿二 廿三 廿四 廿五 廿六 廿七 廿八 廿九 三十'.split(' ');
const lunarDate = new Intl.DateTimeFormat('zh-Hans-u-ca-chinese', { month: 'long', day: 'numeric' });
const localDate = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });

export type CalendarBlock = TimelineTask & { allDay: boolean; dayIndex: number };

export function calendarOffset(date: Date): number {
  return Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - anchor) / dayMs);
}

export function calendarDay(offset: number, now: Date) {
  const reference = referenceDayMeta(offset);
  const lunar = lunarDate.formatToParts(reference.dateObj);
  const lunarDay = Number(lunar.find((part) => part.type === 'day')?.value);
  return {
    ...reference,
    dateStr: localDate.format(reference.dateObj),
    isToday: offset === calendarOffset(now),
    lunar: lunarDay === 1
      ? lunar.find((part) => part.type === 'month')?.value ?? '初一'
      : lunarDays[lunarDay - 1] ?? '',
  };
}

const lunarYearMonthFormat = new Intl.DateTimeFormat('zh-Hans-u-ca-chinese', { year: 'numeric', month: 'long' });
const englishLunarMonthFormat = new Intl.DateTimeFormat('en-US-u-ca-chinese', { month: 'long', year: 'numeric' });
const lunarMonthAlias: Record<string, string> = { 一月: '正月', 十一月: '冬月', 十二月: '腊月' };

/** Lunar year + month for week/month headers, e.g. '丙午年十月'. Day view keeps the exact lunar day. */
export function lunarYearMonth(date: Date, locale: ResolvedLocale = 'zh-CN'): string {
  if (locale === 'en-US') return englishLunarMonthFormat.format(date);
  const parts = lunarYearMonthFormat.formatToParts(date);
  const yearName = parts.find((part) => (part.type as string) === 'yearName')?.value ?? '';
  const rawMonth = parts.find((part) => part.type === 'month')?.value ?? '';
  const leap = rawMonth.startsWith('闰');
  const base = leap ? rawMonth.slice(1) : rawMonth;
  const month = (leap ? '闰' : '') + (lunarMonthAlias[base] ?? base);
  return `${yearName}${yearName.endsWith('年') ? '' : '年'}${month}`;
}

export function weekStart(offset: number) {
  return offset - ((offset % 7 + 7) % 7);
}

export function calendarYear(year: number, now: Date, byDay: Map<number, CalendarBlock[]>) {
  return generateYearCalendar(year).map((month) => ({
    ...month,
    cells: month.cells.map((cell) => {
      if (!cell.inMonth) return cell;
      const offset = calendarOffset(new Date(year, month.monthIndex, cell.dayNum));
      return { ...cell, isToday: offset === calendarOffset(now), density: Math.min(2, byDay.get(offset)?.length ?? 0) };
    }),
  }));
}

export function dateAtMinute(day: Date, minute: number) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, Math.round(minute)).toISOString();
}

export type CalendarColorPrefs = Pick<UserPreferences, 'weekColorMode' | 'weekViewColor' | 'weekViewOpacity'>;

export type ClassifiedCalendarBlocks = {
  /** 活跃集：todo + completed。折叠占用、车道、拖拽候选只来自这里。 */
  byDay: Map<number, CalendarBlock[]>;
  /** 展示集：abandoned。与 byDay 同形，不参与折叠占用/车道/拖拽。 */
  abandonedByDay: Map<number, CalendarBlock[]>;
};

/**
 * 一处分类 + 分组：无 startAt/dueAt 的任务两边都不进；abandoned 只进 abandonedByDay；
 * 其余（todo/completed）进 byDay。分组、排序、颜色、跨天段切分两边完全一致。
 */
export function classifyCalendarBlocks(
  tasks: readonly Task[],
  projects: readonly Project[],
  tags: readonly Tag[],
  preferences: CalendarColorPrefs,
  palette: CalendarPalette = factoryPalette,
): ClassifiedCalendarBlocks {
  const active = new Map<number, CalendarBlock[]>();
  const abandoned = new Map<number, CalendarBlock[]>();
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const tagById = new Map(tags.map((tag) => [tag.id, tag]));
  for (const task of tasks) {
    const startValue = task.startAt ?? task.dueAt;
    if (!startValue) continue;
    const target = task.status === 'abandoned' ? abandoned : active;
    const startLocal = localDateTime(startValue, task.isAllDay ? task.timezone ?? timezone : timezone);
    if (!startLocal) continue;
    const day = new Date(`${startLocal.slice(0, 10)}T12:00:00`);
    const dayIndex = calendarOffset(day);
    const allDay = task.isAllDay || startLocal.length === 10;
    const [, hours = 0, minutes = 0] = /T(\d\d):(\d\d)/.exec(startLocal) ?? [];
    const start = allDay ? 0 : Number(hours) * 60 + Number(minutes);
    const duration = task.startAt && task.endAt ? (Date.parse(task.endAt) - Date.parse(task.startAt)) / 60_000 : 30;
    const endLocal = !allDay && task.startAt && task.endAt && duration > 0 ? localDateTime(task.endAt, timezone) : '';
    const endDay = endLocal ? calendarOffset(new Date(`${endLocal.slice(0, 10)}T12:00:00`)) : dayIndex;
    const [, endHours = 0, endMinutes = 0] = /T(\d\d):(\d\d)/.exec(endLocal) ?? [];
    const segments = splitDaySegments(dayIndex, start, endDay, Number(endHours) * 60 + Number(endMinutes), duration > 0 ? duration : 30);
    const tag = task.tagIds.map((id) => tagById.get(id)).find((item) => item);
    const project = task.projectId ? projectById.get(task.projectId) : undefined;
    const fallback = preferences.weekViewColor ?? project?.colorHex ?? palette.accent;
    const tagColor = tag && resolveTagColor(tag.id, tag.colorHex);
    const color = preferences.weekColorMode === 'priority' ? palette.priority[task.priority] ?? palette.accent
      : preferences.weekColorMode === 'tag' ? tagColor ?? NEUTRAL_TASK_COLOR
      : project?.colorHex ?? fallback;
    const opacity = preferences.weekViewOpacity * (preferences.weekColorMode === 'tag' ? tag?.opacity ?? 1 : 1);
    for (const segment of segments) {
      const items = target.get(segment.dayIndex) ?? [];
      items.push({
        task, range: { start: segment.start, end: segment.end }, label: segment.continuesBefore ? '00:00' : startLocal.slice(11, 16),
        color, opacity, tag: tag?.name, dayIndex: segment.dayIndex, allDay,
        continuesBefore: segment.continuesBefore, continuesAfter: segment.continuesAfter,
      });
      target.set(segment.dayIndex, items);
    }
  }
  for (const groups of [active, abandoned]) {
    for (const items of groups.values()) items.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.range.start - b.range.start);
  }
  return { byDay: active, abandonedByDay: abandoned };
}

export function useCalendarData() {
  const tasks = useEntities('task');
  const projects = useEntities('project');
  const tags = useEntities('tag');
  const preferences = usePreferences();
  const mode = useResolvedTheme();
  const overrides = useCustomThemeStore((state) => state.theme[mode]);
  const palette = useMemo<CalendarPalette>(() => {
    const colors = effectiveColors(mode, overrides);
    return { accent: colors.accent, priority: [colors.priorityNone, colors.priorityLow, colors.priorityMedium, colors.priorityHigh] };
  }, [mode, overrides]);
  const { byDay, abandonedByDay } = useMemo(
    () => classifyCalendarBlocks(tasks, projects, tags, {
      weekColorMode: preferences.weekColorMode,
      weekViewColor: preferences.weekViewColor,
      weekViewOpacity: preferences.weekViewOpacity,
    }, palette),
    [tasks, projects, tags, preferences.weekColorMode, preferences.weekViewColor, preferences.weekViewOpacity, palette],
  );
  return { byDay, abandonedByDay, tags, preferences };
}
