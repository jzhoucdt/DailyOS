import { t } from '../../i18n';
import type { TimeRange } from './timeline';

/** 已放弃幽灵层的噪音上界：同一天最多原位画 3 块；同一 30 分钟窗口只画 1 块，其余收进 chip。 */
export const GHOST_DAY_LIMIT = 3;
export const GHOST_WINDOW_MINUTES = 30;
/** 幽灵块的最小可见高度（px）；热点徽标是固定像素尺寸，不随块高缩放。 */
export const GHOST_MIN_HEIGHT = 20;

export interface GhostItem { task: { id: string }; range: TimeRange; allDay: boolean }
export interface GhostFoldBand extends TimeRange { folded: boolean }
export interface GhostDayLayout<T extends GhostItem> {
  /** 进全天栏（仅当该视图有全天栏时才会非空）。 */
  allDay: T[];
  /** 在时间轴 / 议程原位画出。 */
  inPlace: T[];
  /** 归并进「已放弃 N」chip：收起折叠带内、窗口或总量超限、无全天栏的全天块。 */
  chip: T[];
}

const byAllDayThenStart = <T extends GhostItem>(a: T, b: T) => Number(b.allDay) - Number(a.allDay) || a.range.start - b.range.start;

/** 块区间完整落在某条已收起（folded）的折叠带内。展开中的折叠带 folded 为 false，不算。 */
export function inFoldedBand(range: TimeRange, folds: readonly GhostFoldBand[]): boolean {
  return folds.some((band) => band.folded && range.start >= band.start && range.end <= band.end);
}

/**
 * 单日已放弃块的分流：全天块 → 全天栏或 chip；收起折叠带内 → chip；
 * 其余按开始时间扫描，同一 30 分钟窗口（以窗口内第一块的开始为起点）只留第一块，且原位最多 GHOST_DAY_LIMIT 块，超出的进 chip。
 * 纯函数：只读 items / folds，不影响折叠占用与车道。
 */
export function layoutGhostDay<T extends GhostItem>(items: readonly T[], folds: readonly GhostFoldBand[], hasAllDayBar: boolean, activeRanges: readonly TimeRange[] = []): GhostDayLayout<T> {
  const allDay: T[] = [];
  const chip: T[] = [];
  const timed: T[] = [];
  for (const item of items) {
    if (item.allDay) (hasAllDayBar ? allDay : chip).push(item);
    else if (inFoldedBand(item.range, folds)) chip.push(item);
    else if (activeRanges.some((active) => item.range.start < active.end && active.start < item.range.end)) chip.push(item); // 与活跃块重叠时徽标会被盖住，改进 chip 保证可达
    else timed.push(item);
  }
  timed.sort(byAllDayThenStart);
  const inPlace: T[] = [];
  let windowStart = -Infinity;
  for (const item of timed) {
    if (item.range.start - windowStart < GHOST_WINDOW_MINUTES || inPlace.length >= GHOST_DAY_LIMIT) chip.push(item);
    else { inPlace.push(item); windowStart = item.range.start; }
  }
  chip.sort(byAllDayThenStart);
  return { allDay, inPlace, chip };
}

/** chip 文案：有原位块时是「+N 已放弃」（超出部分），否则是「已放弃 N」。 */
export function ghostChipText(chipCount: number, inPlaceCount: number): string {
  return inPlaceCount > 0 ? t('calendar.moreAbandoned', { count: chipCount }) : t('calendar.abandonedCount', { count: chipCount });
}

/** 跨天多段共享同一 task.id：恢复按 id 去重，一次处理。 */
export function ghostTaskIds(items: readonly { task: { id: string } }[]): string[] {
  return [...new Set(items.map((item) => item.task.id))];
}

/** 按 task.id 聚合所有分段；长度 > 1 即为跨天任务。 */
export function ghostSegmentsByTask<T extends { task: { id: string } }>(items: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.task.id, [...(groups.get(item.task.id) ?? []), item]);
  return groups;
}
