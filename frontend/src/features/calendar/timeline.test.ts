import { describe, expect, it } from 'vitest';
import { FIT_MIN_NORMAL_HOUR, FIT_SLACK_PX, MAX_OVERLAP_LANES, ZERO_DURATION_MIN_HEIGHT, changeRange, clockTime, computeFitHourHeight, findEmptyFolds, fitContentHeight, fitTier, foldBarHeight, layoutDenseBlocks, layoutOverlaps, minuteAtY, pinchHeight, snapStep, splitDaySegments, timelineBands, yAtMinute } from './timeline';
import { ghostChipText, ghostSegmentsByTask, ghostTaskIds, layoutGhostDay, type GhostFoldBand } from './abandonedGhosts';
import { UNDO_DURATION_MS, checkButtonShape, createCompletionUndo, isUndoExpired, undoRemainingMs } from './completionToggle';
import { useI18nStore } from '../../i18n';

describe('calendar time-block gestures', () => {
  it('snaps moves to a quarter hour and preserves duration and grab offset', () => {
    expect(changeRange('move', { start: 540, end: 585 }, 626, 10)).toEqual({ start: 615, end: 660 });
    expect(changeRange('move', { start: 540, end: 585 }, 1438)).toEqual({ start: 1395, end: 1440 });
  });

  it('resizes either edge while retaining at least one quarter hour', () => {
    const original = { start: 540, end: 600 };
    expect(changeRange('start', original, 570)).toEqual({ start: 570, end: 600 });
    expect(changeRange('start', original, 650)).toEqual({ start: 585, end: 600 });
    expect(changeRange('end', original, 525)).toEqual({ start: 540, end: 555 });
    expect(changeRange('end', original, 639)).toEqual({ start: 540, end: 645 });
  });

  it('extends a default 30-minute block downward within the selected day', () => {
    const original = { start: 540, end: 570 };
    expect(changeRange('create', original, 550)).toEqual(original);
    expect(changeRange('create', original, 626)).toEqual({ start: 540, end: 630 });
    expect(changeRange('create', original, 1500).end).toBe(1440);
  });

  it('maps snapped pointer coordinates correctly after a folded period and zoom', () => {
    for (const scale of [15, 52, 160]) {
      const bands = timelineBands(scale, [{ start: 0, end: 540 }, { start: 1080, end: 1440 }]);
      expect(yAtMinute(bands, 540)).toBe(foldBarHeight);
      expect(minuteAtY(bands, yAtMinute(bands, 615))).toBe(615);
      expect(clockTime(bands.at(-1)!.end)).toBe('24:00');
    }
  });

  it('uses 30, 15 and 5 minute snap tiers', () => {
    expect([snapStep(0), snapStep(1), snapStep(2)]).toEqual([30, 15, 5]);
    expect(changeRange('move', { start: 540, end: 585 }, 554, 0, snapStep(0))).toEqual({ start: 540, end: 585 });
    expect(changeRange('move', { start: 540, end: 585 }, 557, 0, snapStep(2))).toEqual({ start: 555, end: 600 });
  });

  it('keeps core daytime 08:00-22:00 expanded and only folds empty sleep/late-night spans', () => {
    expect(findEmptyFolds([{ start: 9 * 60, end: 10 * 60 }], 12 * 60)).toEqual([
      { start: 0, end: 8 * 60 },
      { start: 22 * 60, end: 24 * 60 },
    ]);
    // Now inside an empty night band: the band stays ONE fold (no split by the now-line).
    expect(findEmptyFolds([{ start: 9 * 60, end: 10 * 60 }], 7 * 60)).toEqual([
      { start: 0, end: 8 * 60 },
      { start: 22 * 60, end: 24 * 60 },
    ]);
    expect(findEmptyFolds([], 2 * 60 + 10)).toEqual([{ start: 0, end: 8 * 60 }, { start: 22 * 60, end: 24 * 60 }]);
  });

  it('keeps a stray midnight task directly above the fold before the morning schedule', () => {
    const folds = findEmptyFolds([{ start: 5, end: 35 }, { start: 480, end: 540 }], null);
    expect(folds[0]).toEqual({ start: 60, end: 480 });
    const bands = timelineBands(52, folds);
    expect(yAtMinute(bands, 480)).toBe(52 + foldBarHeight);
  });

  it('maps time below the fold button throughout its expansion', () => {
    for (const expansion of [.25, .5, 1]) {
      const bands = timelineBands(52, [{ start: 60, end: 480, expansion }]);
      expect(yAtMinute(bands, 60)).toBe(52 + foldBarHeight);
      expect(minuteAtY(bands, yAtMinute(bands, 185))).toBeCloseTo(185);
    }
  });

  it('splits a cross-day timed task into per-day segments', () => {
    expect(splitDaySegments(10, 443, 11, 180)).toEqual([
      { dayIndex: 10, start: 443, end: 1440, continuesBefore: false, continuesAfter: true },
      { dayIndex: 11, start: 0, end: 180, continuesBefore: true, continuesAfter: false },
    ]);
    expect(splitDaySegments(10, 1320, 12, 60).map((s) => [s.dayIndex, s.start, s.end, s.continuesBefore, s.continuesAfter])).toEqual([
      [10, 1320, 1440, false, true], [11, 0, 1440, true, true], [12, 0, 60, true, false],
    ]);
    expect(splitDaySegments(10, 1320, 11, 0)).toEqual([{ dayIndex: 10, start: 1320, end: 1440, continuesBefore: false, continuesAfter: false }]);
    expect(splitDaySegments(10, 540, 10, 600, 45)).toEqual([{ dayIndex: 10, start: 540, end: 585, continuesBefore: false, continuesAfter: false }]);
  });

  it('unfolds the hours occupied by a next-day continuation', () => {
    expect(findEmptyFolds([{ start: 0, end: 180 }], null)).toEqual([{ start: 180, end: 480 }, { start: 1320, end: 1440 }]);
  });

  it('lays overlapping timeblocks into stable non-overlapping lanes', () => {
    const layout = layoutOverlaps([{ range: { start: 540, end: 600 } }, { range: { start: 570, end: 630 } }, { range: { start: 600, end: 650 } }]);
    expect(layout.map(({ lane, lanes }) => [lane, lanes])).toEqual([[0, 2], [1, 2], [0, 2]]);
  });

  it('assigns separate lanes to two blocks at the same time (models active + abandoned coexistence)', () => {
    const layout = layoutDenseBlocks([
      { range: { start: 600, end: 660 } },
      { range: { start: 600, end: 660 } },
    ]);
    expect(layout.blocks).toHaveLength(2);
    expect(layout.overflowCount).toBe(0);
    const lanes = layout.blocks.map((b) => b.lane).sort();
    expect(lanes).toEqual([0, 1]);
    expect(layout.blocks.every((b) => b.lanes === 2)).toBe(true);
    expect(layout.blocks.every((b) => !b.overflow)).toBe(true);
  });

  it('caps dense normal overlaps at MAX_OVERLAP_LANES and folds the rest into an overflow count', () => {
    const sameWindow = Array.from({ length: 12 }, (_, index) => ({ range: { start: 970, end: 1000 }, id: index }));
    const { blocks, overflowCount } = layoutDenseBlocks(sameWindow);
    expect(overflowCount).toBe(12 - MAX_OVERLAP_LANES);
    const visible = blocks.filter((block) => !block.overflow);
    expect(visible).toHaveLength(MAX_OVERLAP_LANES);
    expect(visible.every((block) => block.lanes === MAX_OVERLAP_LANES)).toBe(true);
    // No visible block is split into a 1/12 rail: lane index stays within the capped columns.
    expect(visible.every((block) => block.lane < MAX_OVERLAP_LANES)).toBe(true);
  });

  it('caps overlap lanes independently for each cluster in a day', () => {
    const { blocks, overflowCount } = layoutDenseBlocks([
      { range: { start: 540, end: 600 } },
      { range: { start: 570, end: 630 } },
      { range: { start: 720, end: 780 } },
      ...Array.from({ length: 4 }, (_, index) => ({ range: { start: 900 + index, end: 960 } })),
    ]);

    expect(blocks).toMatchObject([
      { lane: 0, lanes: 2, overflow: false },
      { lane: 1, lanes: 2, overflow: false },
      { lane: 0, lanes: 1, overflow: false },
      { lane: 0, lanes: MAX_OVERLAP_LANES, overflow: false },
      { lane: 1, lanes: MAX_OVERLAP_LANES, overflow: false },
      { lane: 2, lanes: MAX_OVERLAP_LANES, overflow: false },
      { lane: 2, lanes: MAX_OVERLAP_LANES, overflow: true },
    ]);
    expect(overflowCount).toBe(1);
  });

  it('renders zero-duration blocks full-width without sharing overlap lanes', () => {
    const mixed = [
      { range: { start: 970, end: 1070 } },
      ...Array.from({ length: 11 }, (_, index) => ({ range: { start: 970 + index, end: 970 + index } })),
    ];
    const { blocks, overflowCount } = layoutDenseBlocks(mixed);
    const zero = blocks.filter((block) => block.zeroDuration);
    expect(zero).toHaveLength(11);
    expect(zero.every((block) => block.lanes === 1)).toBe(true);
    const normal = blocks.filter((block) => !block.zeroDuration);
    expect(normal).toHaveLength(1);
    expect(overflowCount).toBe(0);
    expect(ZERO_DURATION_MIN_HEIGHT).toBeGreaterThanOrEqual(20);
  });

  it('folds an empty 22:00-24:00 and keeps 08:00-22:00 plus the current hour open', () => {
    expect(findEmptyFolds([], null)).toEqual([{ start: 0, end: 480 }, { start: 1320, end: 1440 }]);
    expect(findEmptyFolds([{ start: 540, end: 600 }], 12 * 60)).toContainEqual({ start: 1320, end: 1440 });
    const bands = timelineBands(52, findEmptyFolds([], null).map((fold) => ({ ...fold, expansion: 0 })));
    expect(bands.filter((band) => band.folded).map((band) => [band.start, band.end])).toEqual([[0, 480], [1320, 1440]]);
    expect(clockTime(bands.at(-1)!.end)).toBe('24:00');
    // The current hour (22) stays open, but 23:00-24:00 is still a 60-minute fold.
    expect(findEmptyFolds([], 22 * 60 + 30)).toEqual([{ start: 0, end: 480 }, { start: 1380, end: 1440 }]);
  });

  it('folds by the hour matrix: daytime always open, current hour open, past evening hours open', () => {
    // 13:00, no tasks
    expect(findEmptyFolds([], 13 * 60)).toEqual([{ start: 0, end: 480 }, { start: 1320, end: 1440 }]);
    // 22:30, no tasks: 22 stays open, 23-24 folds
    expect(findEmptyFolds([], 22 * 60 + 30)).toEqual([{ start: 0, end: 480 }, { start: 1380, end: 1440 }]);
    // 23:30, no tasks: past evening hours stay expanded, only the early morning folds
    expect(findEmptyFolds([], 23 * 60 + 30)).toEqual([{ start: 0, end: 480 }]);
    // 00:05 task: 00 stays open, 01-08 folds
    expect(findEmptyFolds([{ start: 5, end: 35 }], null)).toEqual([{ start: 60, end: 480 }, { start: 1320, end: 1440 }]);
    // 22:10 task: 22 stays open, 23-24 folds
    expect(findEmptyFolds([{ start: 22 * 60 + 10, end: 22 * 60 + 40 }], null)).toEqual([{ start: 0, end: 480 }, { start: 1380, end: 1440 }]);
    // 03:00 task: 03 stays open, 00-03 and 04-08 fold separately
    expect(findEmptyFolds([{ start: 180, end: 210 }], null)).toEqual([{ start: 0, end: 180 }, { start: 240, end: 480 }, { start: 1320, end: 1440 }]);
    // 08-22 is never folded, even when empty (task at 9-10, current 12:00)
    expect(findEmptyFolds([{ start: 9 * 60, end: 10 * 60 }], 12 * 60)).toEqual([{ start: 0, end: 480 }, { start: 1320, end: 1440 }]);
  });

  it('keeps a shared week-grid hour open when any day has a task there, while still folding 23:00-24:00 by default', () => {
    expect(findEmptyFolds([{ start: 22 * 60, end: 22 * 60 + 30 }], 13 * 60)).toEqual([{ start: 0, end: 480 }, { start: 1380, end: 1440 }]);
  });

  it('fits the visible window to the container for each container/visible-hours/fold-bar combination', () => {
    const rows: Array<[number, number, number, number, number, 'normal' | 'compact']> = [
      [500, 14, 2, 33, 498, 'normal'],
      [700, 14, 2, 47, 694, 'normal'],
      [900, 14, 2, 61, 890, 'normal'],
      [500, 24, 2, 19, 492, 'compact'],
      [700, 24, 2, 27, 684, 'normal'],
      [900, 24, 2, 35, 876, 'normal'],
      [500, 24, 0, 20, 480, 'compact'],
      [700, 24, 0, 29, 696, 'normal'],
      [900, 24, 0, 37, 888, 'normal'],
    ];
    for (const [container, visible, folds, hourHeight, content, tier] of rows) {
      const fitted = computeFitHourHeight(container, visible, folds, foldBarHeight);
      expect(fitted).toBe(hourHeight);
      const total = fitContentHeight(fitted, visible, folds, foldBarHeight);
      expect(total).toBe(content);
      expect(total).toBeLessThanOrEqual(container + FIT_SLACK_PX);
      expect(fitTier(fitted)).toBe(tier);
    }
    expect(computeFitHourHeight(0, 24, 0, foldBarHeight)).toBe(FIT_MIN_NORMAL_HOUR);
    expect(computeFitHourHeight(500, 0, 0, foldBarHeight)).toBe(FIT_MIN_NORMAL_HOUR);
    expect(FIT_MIN_NORMAL_HOUR).toBe(24);
  });

  it('renders the default state with folded early-morning and late-evening bands ending at 24:00', () => {
    const folds = findEmptyFolds([], 13 * 60);
    const bands = timelineBands(52, folds.map((fold) => ({ ...fold, expansion: 0 })));
    const morning = bands.find((band) => band.start === 0 && band.end === 480);
    const evening = bands.find((band) => band.start === 1320 && band.end === 1440);
    expect(morning).toBeDefined();
    expect(morning!.folded).toBe(true);
    expect(evening).toBeDefined();
    expect(evening!.folded).toBe(true);
    expect(clockTime(bands.at(-1)!.end)).toBe('24:00');
  });

  it('never produces zero-length or sub-one-hour folds from degenerate ranges', () => {
    const folds = findEmptyFolds([{ start: 480, end: 480 }, { start: Number.NaN, end: Number.NaN }, { start: 600, end: 300 }, { start: 1500, end: 1600 }, { start: -60, end: -10 }], null);
    expect(folds).toEqual([{ start: 0, end: 480 }, { start: 1320, end: 1440 }]);
    for (const fold of folds) expect(fold.end - fold.start).toBeGreaterThanOrEqual(60);
  });

  it('occupies only the minutes a late task covers, so earlier tasks do not block 22:00-24:00', () => {
    expect(findEmptyFolds([{ start: 20 * 60, end: 21 * 60 }], null)).toContainEqual({ start: 1320, end: 1440 });
    expect(findEmptyFolds([{ start: 21 * 60 + 40, end: 22 * 60 }], null)).toContainEqual({ start: 1320, end: 1440 });
    // A 22:30-23:00 task only occupies hour 22; hour 23 is empty, so 23-24 folds.
    expect(findEmptyFolds([{ start: 22 * 60 + 30, end: 23 * 60 }], null)).toEqual([{ start: 0, end: 480 }, { start: 1380, end: 1440 }]);
    expect(findEmptyFolds([{ start: 30, end: 90 }], null)).toEqual([{ start: 120, end: 480 }, { start: 1320, end: 1440 }]);
  });

  it('scales pinch height continuously from the start height instead of jumping between tiers', () => {
    const heights = [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.8, 2.2].map((ratio) => pinchHeight(58, ratio, 30, 144));
    for (let index = 1; index < heights.length; index++) expect(heights[index]!).toBeGreaterThan(heights[index - 1]!);
    expect(new Set(heights.map((height) => Math.round(height))).size).toBe(heights.length);
    expect(pinchHeight(58, 1, 30, 144)).toBe(58);
  });

  it('damps pinch ratio lightly and clamps the result to the zoom limits', () => {
    expect(pinchHeight(60, 2, 30, 144)).toBeLessThan(120);
    expect(pinchHeight(60, 2, 30, 144)).toBeGreaterThan(60);
    expect(pinchHeight(60, 2, 30, 144, 1)).toBeCloseTo(120);
    expect(pinchHeight(100, 10, 30, 144)).toBe(144);
    expect(pinchHeight(40, 0.1, 30, 144)).toBe(30);
  });

  it('treats non-finite or non-positive pinch ratios as no change', () => {
    for (const ratio of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) expect(pinchHeight(58, ratio, 30, 144)).toBe(58);
  });

});

describe('abandoned ghost layout', () => {
  const ghost = (id: string, start: number, end = start + 30, allDay = false) => ({ task: { id }, range: { start, end }, allDay });
  const ids = (items: { task: { id: string } }[]) => items.map((item) => item.task.id);
  const noFolds: GhostFoldBand[] = [];

  it('keeps at most 3 ghosts in place per day and moves the rest into the chip', () => {
    const layout = layoutGhostDay([ghost('a', 480), ghost('b', 540), ghost('c', 600), ghost('d', 660), ghost('e', 720)], noFolds, false);
    expect(ids(layout.inPlace)).toEqual(['a', 'b', 'c']);
    expect(ids(layout.chip)).toEqual(['d', 'e']);
  });

  it('keeps one ghost per 30-minute window and sends the extra one to the chip', () => {
    const layout = layoutGhostDay([ghost('a', 600), ghost('b', 615), ghost('c', 630)], noFolds, false);
    expect(ids(layout.inPlace)).toEqual(['a', 'c']);
    expect(ids(layout.chip)).toEqual(['b']);
  });

  it('merges ghosts inside a folded band into the chip but draws them once the band is expanded', () => {
    const late = ghost('late', 1330, 1360);
    expect(layoutGhostDay([late], [{ start: 1320, end: 1440, folded: true }], false)).toMatchObject({ inPlace: [], chip: [late] });
    expect(layoutGhostDay([late], [{ start: 1320, end: 1440, folded: false }], false)).toMatchObject({ inPlace: [late], chip: [] });
  });

  it('sends all-day ghosts to the all-day bar when there is one, otherwise to the chip', () => {
    const allDay = ghost('all', 0, 0, true);
    expect(layoutGhostDay([allDay], noFolds, true)).toMatchObject({ allDay: [allDay], inPlace: [], chip: [] });
    expect(layoutGhostDay([allDay], noFolds, false)).toMatchObject({ allDay: [], inPlace: [], chip: [allDay] });
  });

  it('moves a ghost that overlaps an active block into the chip so its badge stays reachable', () => {
    const layout = layoutGhostDay([ghost('a', 600), ghost('b', 780)], noFolds, false, [{ start: 590, end: 650 }]);
    expect(ids(layout.inPlace)).toEqual(['b']);
    expect(ids(layout.chip)).toEqual(['a']);
  });

  it('formats the chip text and recognises cross-day segments sharing one task id', () => {
    useI18nStore.getState().setLanguage('zh-CN');
    expect(ghostChipText(2, 3)).toBe('+2 已放弃');
    expect(ghostChipText(2, 0)).toBe('已放弃 2');
    useI18nStore.getState().setLanguage('en-US');
    expect(ghostChipText(2, 3)).toBe('+2 abandoned');
    expect(ghostChipText(2, 0)).toBe('Abandoned (2)');
    useI18nStore.getState().setLanguage('system');
    const segments = [ghost('x', 1380, 1440), ghost('x', 0, 120), ghost('y', 600)];
    expect(ghostTaskIds(segments)).toEqual(['x', 'y']);
    expect(ghostSegmentsByTask(segments).get('x')).toHaveLength(2);
    expect(ghostSegmentsByTask(segments).get('y')).toHaveLength(1);
  });
});

describe('completion toggle button shape', () => {
  it('collapses to a dot in dense columns and shows the full icon otherwise', () => {
    expect(checkButtonShape({ dense: true, mobile: false, interactive: true }).variant).toBe('dot');
    expect(checkButtonShape({ dense: true, mobile: true, interactive: true }).variant).toBe('dot');
    expect(checkButtonShape({ dense: false, mobile: false, interactive: true }).variant).toBe('icon');
    expect(checkButtonShape({ dense: false, mobile: true, interactive: true }).variant).toBe('icon');
  });

  it('reveals on hover on desktop and is always visible on mobile', () => {
    expect(checkButtonShape({ dense: false, mobile: false, interactive: true }).reveal).toBe('hover');
    expect(checkButtonShape({ dense: true, mobile: false, interactive: true }).reveal).toBe('hover');
    expect(checkButtonShape({ dense: false, mobile: true, interactive: true }).reveal).toBe('always');
    expect(checkButtonShape({ dense: true, mobile: true, interactive: true }).reveal).toBe('always');
  });

  it('keeps the interactive flag from the caller', () => {
    expect(checkButtonShape({ dense: false, mobile: false, interactive: false }).interactive).toBe(false);
    expect(checkButtonShape({ dense: false, mobile: false, interactive: true }).interactive).toBe(true);
  });
});

describe('completion undo notice', () => {
  it('creates a single-item 3s notice anchored at the given time', () => {
    expect(UNDO_DURATION_MS).toBe(3000);
    expect(createCompletionUndo(1000)).toEqual({ count: 1, duration: 3000, expiresAt: 4000 });
  });

  it('counts down and clamps at zero', () => {
    const notice = createCompletionUndo(1000);
    expect(undoRemainingMs(notice, 1000)).toBe(3000);
    expect(undoRemainingMs(notice, 3999)).toBe(1);
    expect(undoRemainingMs(notice, 4000)).toBe(0);
    expect(undoRemainingMs(notice, 9000)).toBe(0);
  });

  it('expires exactly at the 3s boundary', () => {
    const notice = createCompletionUndo(1000);
    expect(isUndoExpired(notice, 3999)).toBe(false);
    expect(isUndoExpired(notice, 4000)).toBe(true);
  });
});
