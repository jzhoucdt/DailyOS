export const dayMinutes = 24 * 60;
export const quarterHour = 15;
export const foldBarHeight = 18;
export const MIN_FOLD_MINUTES = 60;
export const CORE_START_HOUR = 8;
export const CORE_END_HOUR = 22;
export interface TimeRange { start: number; end: number; }
export interface TimelineBand extends TimeRange { top: number; height: number; folded: boolean; expansion: number; }
export type RangeGesture = 'create' | 'move' | 'start' | 'end';
export type ZoomTier = 0 | 1 | 2;
type Fold = TimeRange & { expansion?: number };

export function clamp(value: number, low: number, high: number): number { return Math.min(high, Math.max(low, value)); }
export function snapStep(tier: ZoomTier): number { return [30, quarterHour, 5][tier]!; }
export function snap(minutes: number, step = quarterHour): number { return Math.round(minutes / step) * step; }

/** Continuous pinch zoom: scales the height captured at pinch start by the finger-span ratio (lightly damped via a power curve), clamped to [low, high]. Non-finite or non-positive ratios are treated as 1 (no change). */
export function pinchHeight(startHeight: number, ratio: number, low: number, high: number, damping = 0.9): number {
  const safe = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  return clamp(startHeight * Math.pow(safe, damping), low, high);
}

export function findEmptyFolds(ranges: TimeRange[], currentMinute: number | null): TimeRange[] {
  const occupied = Array<boolean>(24).fill(false);
  // Keep core daytime working hours (08:00-22:00) always expanded so users can schedule freely.
  for (let hour = 8; hour < 22; hour++) occupied[hour] = true;
  // Occupancy is computed from each task's actual minutes [from, to); a task only claims the hours it really overlaps.
  for (const range of ranges) {
    if (!Number.isFinite(range.start) || !Number.isFinite(range.end)) continue;
    // Ranges entirely outside the day (before 00:00 or at/after 24:00) occupy nothing; do not clamp them into a phantom block.
    if (range.end < 0 || range.start >= dayMinutes) continue;
    const from = clamp(range.start, 0, dayMinutes);
    const to = clamp(range.end, 0, dayMinutes);
    if (to < from || (from === dayMinutes && to === dayMinutes)) continue;
    const first = Math.floor(from / 60);
    // A zero-length block still occupies the hour it sits in.
    const last = to > from ? Math.ceil(to / 60) : first + 1;
    for (let hour = first; hour < Math.min(24, last); hour++) occupied[hour] = true;
  }
  if (currentMinute !== null) {
    const nowHour = Math.floor(clamp(currentMinute, 0, dayMinutes - 1) / 60);
    // Early-morning (night) band: an empty night stays ONE fold even while now falls inside it; the red now-line only shows a dot on the fold bar.
    if (nowHour >= CORE_START_HOUR) occupied[nowHour] = true;
    // Evening tail: hours already past today are never folded (early-morning past hours still fold).
    for (let hour = CORE_END_HOUR; hour < nowHour; hour++) occupied[hour] = true;
  }
  // Only the early-morning and evening-tail partitions may fold; a fold never crosses into the core daytime partition.
  const foldable = (hour: number) => hour < CORE_START_HOUR || hour >= CORE_END_HOUR;
  const folds: TimeRange[] = [];
  let start = 0;
  for (let hour = 0; hour <= occupied.length; hour++) {
    if (hour < occupied.length && !occupied[hour] && foldable(hour)) continue;
    if ((hour - start) * 60 >= MIN_FOLD_MINUTES) folds.push({ start: start * 60, end: hour * 60 });
    start = hour + 1;
  }
  return folds;
}

export const FIT_SLACK_PX = 2;
export const FIT_MIN_NORMAL_HOUR = 24; // readability floor for the normal tier
export const FIT_MIN_COMPACT_HOUR = 18; // soft floor for the compact tier
export const FIT_MAX_HOUR = 144;

/**
 * Row height in fit mode. avail = C - foldBars*barHeight - SLACK; H_fit = floor(avail / V);
 * clamped to [FIT_MIN_COMPACT_HOUR, maxHourHeight]. Short viewports may drop below 24 into the compact tier, but never below 18.
 */
export function computeFitHourHeight(containerHeight: number, visibleHours: number, foldBarCount: number, barHeight: number, maxHourHeight: number = FIT_MAX_HOUR): number {
  if (!Number.isFinite(containerHeight) || !Number.isFinite(visibleHours) || containerHeight <= 0 || visibleHours <= 0) return FIT_MIN_NORMAL_HOUR;
  const avail = containerHeight - foldBarCount * barHeight - FIT_SLACK_PX;
  return clamp(Math.floor(avail / visibleHours), FIT_MIN_COMPACT_HOUR, maxHourHeight);
}

/** Total content height after fitting = visibleHours*hourHeight + foldBarCount*barHeight. */
export function fitContentHeight(hourHeight: number, visibleHours: number, foldBarCount: number, barHeight: number): number {
  return visibleHours * hourHeight + foldBarCount * barHeight;
}

/** Tier: hourHeight >= 24 is normal; 18..23 is compact; below 18 cannot occur (clamped) and returns fallback purely as a semantic marker. */
export function fitTier(hourHeight: number): 'normal' | 'compact' | 'fallback' {
  if (hourHeight >= FIT_MIN_NORMAL_HOUR) return 'normal';
  if (hourHeight >= FIT_MIN_COMPACT_HOUR) return 'compact';
  return 'fallback';
}

export function timelineBands(hourHeight: number, folds: Fold[]): TimelineBand[] {
  const bands: TimelineBand[] = [];
  let top = 0;
  for (let minute = 0; minute < dayMinutes;) {
    const fold = folds.find(({ start }) => start === minute);
    const end = fold?.end ?? minute + 60;
    const expansion = fold ? fold.expansion ?? 0 : 1;
    const height = fold ? foldBarHeight + hourHeight * (end - minute) / 60 * expansion : hourHeight;
    bands.push({ start: minute, end, top, height, folded: Boolean(fold) && expansion === 0, expansion });
    top += height;
    minute = end;
  }
  return bands;
}
export function minuteAtY(bands: TimelineBand[], y: number): number {
  const band = bands.find(({ top, height }) => y < top + height) ?? bands.at(-1)!;
  const inset = !band.folded && band.end - band.start > 60 ? foldBarHeight : 0;
  return band.start + clamp((y - band.top - inset) / (band.height - inset), 0, 1) * (band.end - band.start);
}
export function yAtMinute(bands: TimelineBand[], minute: number): number {
  const band = bands.find(({ end }) => minute < end) ?? bands.at(-1)!;
  const inset = !band.folded && band.end - band.start > 60 ? foldBarHeight : 0;
  return band.top + inset + clamp((minute - band.start) / (band.end - band.start), 0, 1) * (band.height - inset);
}
export function changeRange(mode: RangeGesture, original: TimeRange, pointer: number, grabOffset = 0, step = quarterHour, magnet?: number): TimeRange {
  const value = magnet ?? snap(pointer - grabOffset, step);
  if (mode === 'start') return { ...original, start: clamp(value, 0, original.end - quarterHour) };
  if (mode === 'create' || mode === 'end') return { ...original, end: clamp(mode === 'create' ? Math.max(original.end, value) : value, original.start + quarterHour, dayMinutes) };
  const duration = original.end - original.start;
  const start = clamp(value, 0, Math.floor((dayMinutes - duration) / step) * step);
  return { start, end: start + duration };
}
export function nearestTaskEdge(mode: RangeGesture, original: TimeRange, pointer: number, offset: number, ranges: TimeRange[], threshold: number): number | undefined {
  const intended = pointer - offset;
  const duration = original.end - original.start;
  const maximum = mode === 'move' ? dayMinutes - duration : mode === 'start' ? original.end - quarterHour : dayMinutes;
  const minimum = mode === 'create' || mode === 'end' ? original.start + quarterHour : 0;
  let nearest: number | undefined;
  let distance = threshold;
  for (const range of ranges) {
    for (const edge of mode === 'move' ? [range.end, range.start - duration] : [range.start, range.end]) {
      const delta = Math.abs(intended - edge);
      if (edge >= minimum && edge <= maximum && delta <= distance) { nearest = edge; distance = delta; }
    }
  }
  return nearest;
}
export function layoutOverlaps<T extends { range: TimeRange }>(items: T[]) {
  const result: Array<{ item: T; lane: number; lanes: number }> = [];
  let groupStart = 0;
  let groupEnd = -1;
  let laneEnds: number[] = [];
  const finish = () => { for (let index = groupStart; index < result.length; index++) result[index]!.lanes = laneEnds.length; };
  for (const item of [...items].sort((a, b) => a.range.start - b.range.start || b.range.end - a.range.end)) {
    if (item.range.start >= groupEnd) { finish(); groupStart = result.length; groupEnd = -1; laneEnds = []; }
    const free = laneEnds.findIndex((end) => end <= item.range.start);
    const lane = free < 0 ? laneEnds.length : free;
    laneEnds[lane] = item.range.end;
    groupEnd = Math.max(groupEnd, item.range.end);
    result.push({ item, lane, lanes: 1 });
  }
  finish();
  return result;
}

/** Side-by-side overlap lanes shown before the rest fold into a "+N" badge. */
export const MAX_OVERLAP_LANES = 3;
/** Minimum rendered height (px) for a zero-duration block so it never collapses to a rail outline. */
export const ZERO_DURATION_MIN_HEIGHT = 22;

export interface DenseBlock<T extends { range: TimeRange }> {
  item: T;
  lane: number;
  lanes: number;
  overflow: boolean;
  zeroDuration: boolean;
}

/**
 * Layout column blocks without ever compressing a column into 1/N thin rails:
 * - zero-duration blocks (`end <= start`) render full-width as thin bars and do not share overlap lanes;
 * - overlapping normal blocks are capped at {@link MAX_OVERLAP_LANES} side-by-side columns,
 *   anything beyond the cap is flagged `overflow` for a "+N" badge.
 */
export function layoutDenseBlocks<T extends { range: TimeRange }>(items: T[]): {
  blocks: DenseBlock<T>[];
  overflowCount: number;
} {
  const zero = items.filter((item) => item.range.end <= item.range.start);
  const normal = items.filter((item) => item.range.end > item.range.start);
  const base = layoutOverlaps(normal);
  const rawLanes = base.reduce((max, entry) => Math.max(max, entry.lanes), 1);
  const lanes = Math.min(rawLanes, MAX_OVERLAP_LANES);
  const blocks: DenseBlock<T>[] = base.map((entry) => ({
    item: entry.item,
    lane: Math.min(entry.lane, MAX_OVERLAP_LANES - 1),
    lanes,
    overflow: entry.lane >= MAX_OVERLAP_LANES,
    zeroDuration: false,
  }));
  for (const item of zero) {
    blocks.push({ item, lane: 0, lanes: 1, overflow: false, zeroDuration: true });
  }
  return { blocks, overflowCount: blocks.filter((block) => block.overflow).length };
}
export interface DaySegment extends TimeRange { dayIndex: number; continuesBefore: boolean; continuesAfter: boolean; }

/** Splits a timed task into one segment per local day it spans (a task ending exactly at 00:00 does not spill onto that day). */
export function splitDaySegments(startDay: number, startMin: number, endDay: number, endMin: number, fallbackDuration = 30): DaySegment[] {
  if (endDay <= startDay) return [{ dayIndex: startDay, start: startMin, end: Math.min(dayMinutes, startMin + fallbackDuration), continuesBefore: false, continuesAfter: false }];
  const last = Math.min(endMin > 0 ? endDay : endDay - 1, startDay + 400);
  const segments: DaySegment[] = [];
  for (let day = startDay; day <= last; day++) {
    segments.push({ dayIndex: day, start: day === startDay ? startMin : 0, end: day === endDay ? endMin : dayMinutes, continuesBefore: day > startDay, continuesAfter: day < last });
  }
  return segments;
}

export function clockTime(minutes: number): string { const rounded = Math.round(minutes); return `${String(Math.floor(rounded / 60)).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`; }
