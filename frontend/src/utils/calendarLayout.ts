import type { Timeblock } from '../types';

export interface PositionedTimeblock {
  block: Timeblock;
  colIndex: number;
  colCount: number;
  hasOverlap: boolean;
}

export interface DynamicDayMeta {
  dayIndex: number; // 0 = Mon 2026-11-30, 2 = Wed 2026-12-02 (Today), 7 = Mon 2026-12-07, etc.
  dateObj: Date;
  year: number;
  month: number; // 1..12
  dateNum: number; // 1..31
  weekday: string; // '周一'..'周日'
  weekdayShort: string; // '一'..'日'
  fullDate: string; // '12/02'
  lunar: string; // '廿二', '初一', '大雪'
  badge: '班' | '休';
  isToday: boolean;
}

const WEEKDAYS_FULL = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const WEEKDAYS_SHORT = ['一', '二', '三', '四', '五', '六', '日'];

const LUNAR_DAYS = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
];

const CN_MONTH_NAMES = [
  '一月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '十一月',
  '十二月',
];

/**
 * Generates dynamic metadata for any day offset relative to Monday 2026-11-30 (dayIndex = 0).
 * Anchored so dayIndex = 2 is Wednesday 2026-12-02 (农历十月廿二 · Today).
 */
export function getDayMeta(dayIndex: number): DynamicDayMeta {
  const base = new Date(2026, 10, 30); // Nov 30, 2026 (Monday)
  const d = new Date(base);
  d.setDate(base.getDate() + dayIndex);

  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const dateNum = d.getDate();
  const wdIdx = ((dayIndex % 7) + 7) % 7;

  // dayIndex 0 = 农历二十 (index 19 in 0-based 30-day lunar cycle), so dayIndex 2 = 廿二
  const lunarIdx = (((19 + dayIndex) % 30) + 30) % 30;
  let lunar = LUNAR_DAYS[lunarIdx]!;
  if (month === 12 && dateNum === 7) lunar = '大雪';
  if (month === 12 && dateNum === 21) lunar = '冬至';
  if (month === 1 && dateNum === 1) lunar = '元旦';

  const isWeekend = wdIdx >= 5;
  const isHoliday = isWeekend || (month === 1 && dateNum === 1);

  return {
    dayIndex,
    dateObj: d,
    year,
    month,
    dateNum,
    weekday: WEEKDAYS_FULL[wdIdx]!,
    weekdayShort: WEEKDAYS_SHORT[wdIdx]!,
    fullDate: `${String(month).padStart(2, '0')}/${String(dateNum).padStart(2, '0')}`,
    lunar,
    badge: isHoliday ? '休' : '班',
    isToday: dayIndex === 2,
  };
}

export function getChineseMonthName(month1Based: number): string {
  return CN_MONTH_NAMES[(month1Based - 1 + 12) % 12]!;
}

/**
 * Formats fractional hour (e.g., 9.25 -> "09:15", 14.75 -> "14:45").
 */
export function formatHour(hour: number): string {
  const clamped = Math.max(0, Math.min(24, hour));
  const totalMins = Math.round(clamped * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function snapToQuarterHour(hour: number, minHour = 7, maxHour = 23.75): number {
  const snapped = Math.round(hour * 4) / 4;
  return Math.max(minHour, Math.min(maxHour, snapped));
}

export function formatDurationZh(durationHours: number): string {
  const totalMins = Math.round(durationHours * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  if (h === 0) return `${m}分钟`;
  if (m === 0) return `${h}小时`;
  return `${h}小时${m}分`;
}

/**
 * Standard calendar interval-packing layout algorithm:
 * Groups overlapping timeblocks into connected clusters and places
 * concurrent blocks cleanly side-by-side without visual collisions.
 */
export function layoutOverlappingBlocks(blocks: Timeblock[]): PositionedTimeblock[] {
  if (blocks.length === 0) return [];

  const sorted = [...blocks].sort((a, b) => {
    if (a.startHour !== b.startHour) return a.startHour - b.startHour;
    return b.durationHours - a.durationHours;
  });

  // 1. Partition into connected overlap clusters
  const clusters: Timeblock[][] = [];
  let currentCluster: Timeblock[] = [];
  let clusterEnd = -Infinity;

  for (const item of sorted) {
    const itemEnd = item.startHour + item.durationHours;
    if (currentCluster.length === 0 || item.startHour < clusterEnd - 0.001) {
      currentCluster.push(item);
      clusterEnd = Math.max(clusterEnd, itemEnd);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterEnd = itemEnd;
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  // 2. Greedy column assignment per cluster
  const result: PositionedTimeblock[] = [];

  for (const cluster of clusters) {
    const colEndTimes: number[] = [];
    const assignments: { block: Timeblock; colIndex: number }[] = [];

    for (const block of cluster) {
      let placedCol = -1;
      for (let c = 0; c < colEndTimes.length; c++) {
        if (colEndTimes[c]! <= block.startHour + 0.001) {
          placedCol = c;
          colEndTimes[c] = block.startHour + block.durationHours;
          break;
        }
      }
      if (placedCol === -1) {
        placedCol = colEndTimes.length;
        colEndTimes.push(block.startHour + block.durationHours);
      }
      assignments.push({ block, colIndex: placedCol });
    }

    const totalCols = colEndTimes.length;
    for (const a of assignments) {
      result.push({
        block: a.block,
        colIndex: a.colIndex,
        colCount: totalCols,
        hasOverlap: totalCols > 1,
      });
    }
  }

  return result;
}

export interface YearMonthGrid {
  monthIndex: number; // 0..11
  name: string;
  cells: {
    dayNum: number;
    inMonth: boolean;
    isToday: boolean;
    density: number; // 0..3
  }[];
}

export function generateYearCalendar(year = 2026): YearMonthGrid[] {
  return CN_MONTH_NAMES.map((name, monthIndex) => {
    const firstDay = new Date(year, monthIndex, 1);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const prevMonthDays = new Date(year, monthIndex, 0).getDate();

    const cells: YearMonthGrid['cells'] = [];

    for (let i = startOffset - 1; i >= 0; i--) {
      cells.push({
        dayNum: prevMonthDays - i,
        inMonth: false,
        isToday: false,
        density: 0,
      });
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const isToday = year === 2026 && monthIndex === 11 && d === 2;
      const hash = (monthIndex * 13 + d * 7) % 11;
      let density = 0;
      if (isToday) density = 3;
      else if (hash === 0 || hash === 3 || hash === 6) density = 2;
      else if (hash === 1 || hash === 4 || hash === 8 || hash === 9) density = 1;

      cells.push({
        dayNum: d,
        inMonth: true,
        isToday,
        density,
      });
    }

    let nextDay = 1;
    while (cells.length < 42) {
      cells.push({
        dayNum: nextDay++,
        inMonth: false,
        isToday: false,
        density: 0,
      });
    }

    return {
      monthIndex,
      name,
      cells,
    };
  });
}
