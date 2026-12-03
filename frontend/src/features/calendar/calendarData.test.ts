import { describe, expect, it } from 'vitest';
import type { Task } from '../../types/domain';
import { calendarOffset, classifyCalendarBlocks, type CalendarBlock, type CalendarColorPrefs } from './calendarData';

const prefs: CalendarColorPrefs = { weekColorMode: 'project', weekViewColor: null, weekViewOpacity: 0.68 };

/** 本地时间 -> ISO，保证测试与机器时区无关。 */
const at = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute).toISOString();
const dayOf = (month: number, day: number) => calendarOffset(new Date(2026, month - 1, day));

function task(over: Partial<Task> & { id: string }): Task {
  return {
    userId: 'u1', version: 1, createdAt: '2026-11-30T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z', deletedAt: null,
    projectId: null, title: over.id, content: null, priority: 0, status: 'todo', isAllDay: false,
    startAt: null, endAt: null, dueAt: null, completedAt: null, timezone: null, rrule: null,
    tagIds: [], reminderOffsets: [], sortOrder: 0,
    ...over,
  };
}

const classify = (tasks: Task[]) => classifyCalendarBlocks(tasks, [], [], prefs);
const ids = (groups: Map<number, CalendarBlock[]>) => [...groups.values()].flat().map((block) => block.task.id).sort();

describe('classifyCalendarBlocks', () => {
  it('puts todo and completed tasks in the active set only', () => {
    const { byDay, abandonedByDay } = classify([
      task({ id: 'todo', status: 'todo', startAt: at(12, 1, 9), endAt: at(12, 1, 10) }),
      task({ id: 'done', status: 'completed', startAt: at(12, 1, 11), endAt: at(12, 1, 12) }),
      task({ id: 'gone', status: 'abandoned', startAt: at(12, 1, 14), endAt: at(12, 1, 15) }),
    ]);
    expect(ids(byDay)).toEqual(['done', 'todo']);
    expect(ids(abandonedByDay)).toEqual(['gone']);
  });

  it('skips tasks without startAt/dueAt in both sets', () => {
    const { byDay, abandonedByDay } = classify([
      task({ id: 'undated-todo' }),
      task({ id: 'undated-abandoned', status: 'abandoned' }),
    ]);
    expect(byDay.size).toBe(0);
    expect(abandonedByDay.size).toBe(0);
  });

  it('gives abandoned blocks the correct minute range and day attribution', () => {
    const { abandonedByDay } = classify([
      task({ id: 'gone', status: 'abandoned', startAt: at(12, 1, 14, 15), endAt: at(12, 1, 15, 45) }),
    ]);
    const blocks = abandonedByDay.get(dayOf(12, 1))!;
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      range: { start: 14 * 60 + 15, end: 15 * 60 + 45 },
      dayIndex: dayOf(12, 1), allDay: false, continuesBefore: false, continuesAfter: false, label: '14:15',
    });
  });

  it('falls back to dueAt and a 30-minute default for abandoned tasks without an end time', () => {
    const { byDay, abandonedByDay } = classify([
      task({ id: 'due-only', status: 'abandoned', dueAt: at(12, 2, 9) }),
    ]);
    expect(byDay.size).toBe(0);
    expect(abandonedByDay.get(dayOf(12, 2))![0]!.range).toEqual({ start: 540, end: 570 });
  });

  it('marks abandoned all-day tasks as allDay on their own day', () => {
    const { abandonedByDay } = classify([
      task({ id: 'gone-allday', status: 'abandoned', isAllDay: true, startAt: '2026-12-03', endAt: '2026-12-03' }),
    ]);
    const block = abandonedByDay.get(dayOf(12, 3))![0]!;
    expect(block.allDay).toBe(true);
    expect(block.range.start).toBe(0);
  });

  it('splits cross-day abandoned tasks into per-day segments', () => {
    const { byDay, abandonedByDay } = classify([
      task({ id: 'gone-overnight', status: 'abandoned', startAt: at(12, 1, 22), endAt: at(12, 2, 2) }),
    ]);
    expect(byDay.size).toBe(0);
    const first = abandonedByDay.get(dayOf(12, 1))![0]!;
    const second = abandonedByDay.get(dayOf(12, 2))![0]!;
    expect(first).toMatchObject({ range: { start: 22 * 60, end: 1440 }, continuesBefore: false, continuesAfter: true });
    expect(second).toMatchObject({ range: { start: 0, end: 120 }, continuesBefore: true, continuesAfter: false, label: '00:00' });
  });

  it('keeps abandoned intervals out of the active ranges used for fold occupancy', () => {
    const { byDay } = classify([
      task({ id: 'todo', startAt: at(12, 1, 9), endAt: at(12, 1, 10) }),
      task({ id: 'gone', status: 'abandoned', startAt: at(12, 1, 14), endAt: at(12, 1, 15) }),
      task({ id: 'gone-late', status: 'abandoned', startAt: at(12, 1, 23), endAt: at(12, 1, 23, 30) }),
    ]);
    const occupied = (byDay.get(dayOf(12, 1)) ?? []).filter((block) => !block.allDay).map((block) => block.range);
    expect(occupied).toEqual([{ start: 540, end: 600 }]);
  });

  it('groups and sorts both sets identically (all-day first, then by start minute)', () => {
    const make = (status: Task['status']) => [
      task({ id: `late-${status}`, status, startAt: at(12, 1, 15), endAt: at(12, 1, 16) }),
      task({ id: `early-${status}`, status, startAt: at(12, 1, 8), endAt: at(12, 1, 9) }),
      task({ id: `allday-${status}`, status, isAllDay: true, startAt: '2026-12-01', endAt: '2026-12-01' }),
    ];
    const { byDay } = classify(make('todo'));
    const { abandonedByDay } = classify(make('abandoned'));
    const order = (groups: Map<number, CalendarBlock[]>) => groups.get(dayOf(12, 1))!.map((block) => block.task.id.split('-')[0]);
    expect(order(byDay)).toEqual(['allday', 'early', 'late']);
    expect(order(abandonedByDay)).toEqual(order(byDay));
  });

  it('produces the same block geometry for a task whether it is active or abandoned', () => {
    const base = { startAt: at(12, 1, 22), endAt: at(12, 2, 1, 30) };
    const strip = (groups: Map<number, CalendarBlock[]>) => [...groups.entries()].map(([day, blocks]) => [day, blocks.map(({ task: _task, ...rest }) => rest)]);
    const active = classify([task({ id: 'x', status: 'todo', ...base })]).byDay;
    const abandoned = classify([task({ id: 'x', status: 'abandoned', ...base })]).abandonedByDay;
    expect(strip(abandoned)).toEqual(strip(active));
  });

  it('provides all blocks (active + abandoned) for combined rendering without hiding either', () => {
    const { byDay, abandonedByDay } = classify([
      task({ id: 'active', status: 'todo', startAt: at(12, 1, 10), endAt: at(12, 1, 11) }),
      task({ id: 'abandoned', status: 'abandoned', startAt: at(12, 1, 10), endAt: at(12, 1, 11) }),
    ]);
    const activeBlocks = byDay.get(dayOf(12, 1)) ?? [];
    const abandonedBlocks = abandonedByDay.get(dayOf(12, 1)) ?? [];
    expect(activeBlocks).toHaveLength(1);
    expect(abandonedBlocks).toHaveLength(1);
    expect(activeBlocks[0]!.task.id).toBe('active');
    expect(abandonedBlocks[0]!.task.id).toBe('abandoned');
    // Both blocks have identical geometry — their ranges fully overlap — so a combined
    // layout would assign them to separate lanes instead of hiding one.
    expect(activeBlocks[0]!.range).toEqual(abandonedBlocks[0]!.range);
  });

  it('keeps abandoned blocks out of byDay even when they overlap with active tasks on the same day', () => {
    const { byDay, abandonedByDay } = classify([
      task({ id: 'a1', status: 'todo', startAt: at(12, 1, 9), endAt: at(12, 1, 10) }),
      task({ id: 'a2', status: 'abandoned', startAt: at(12, 1, 9, 15), endAt: at(12, 1, 10, 15) }),
      task({ id: 'a3', status: 'abandoned', startAt: at(12, 1, 11), endAt: at(12, 1, 12) }),
    ]);
    expect(ids(byDay)).toEqual(['a1']);
    expect(ids(abandonedByDay)).toEqual(['a2', 'a3']);
  });
});
