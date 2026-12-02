import { describe, expect, it } from 'vitest';
import type { Task } from '../../types/domain';
import { END_REMINDER, PERSISTENT_REMINDER } from './reminderMeta';
import { defaultNewTaskRange, emptyTaskRange, taskRange, timingPatch } from './taskTiming';

describe('new-task reminder defaults', () => {
  it('seeds [0, 5] only when a date anchor exists; without an anchor reminders stay empty', () => {
    expect(defaultNewTaskRange({ ...emptyTaskRange, date: '2026-12-01' }).reminderOffsets).toEqual([0, 5]);
    expect(defaultNewTaskRange(emptyTaskRange).reminderOffsets).toEqual([]);
  });

  it('create mode strips reminders when there is no time anchor, but keeps the field explicit as []', () => {
    const patch = timingPatch({ ...emptyTaskRange, reminderOffsets: [0, 5] }, 'create');
    expect(patch.dueAt).toBeNull();
    expect(patch.startAt).toBeNull();
    expect(patch.reminderOffsets).toEqual([]);
  });

  it('create mode keeps the chosen reminders when an anchor exists', () => {
    const patch = timingPatch(
      { ...emptyTaskRange, date: '2026-12-01', startTime: '09:00', reminderOffsets: [0, 5] },
      'create',
    );
    expect(patch.reminderOffsets).toEqual([0, 5]);
  });

  it('edit mode echoes the task own offsets instead of injecting defaults', () => {
    const task = { reminderOffsets: [15, END_REMINDER, PERSISTENT_REMINDER] } as Task;
    const patch = timingPatch(
      { ...emptyTaskRange, date: '2026-12-01', reminderOffsets: [15, END_REMINDER, PERSISTENT_REMINDER] },
      'due',
      task,
    );
    expect(patch.reminderOffsets).toEqual([15, END_REMINDER, PERSISTENT_REMINDER]);
  });

  it('taskRange preserves the record own END/PERSISTENT markers for the detail drawer echo', () => {
    const record = {
      dueAt: '2026-12-01T09:00:00.000Z', startAt: null, endAt: null, isAllDay: false, timezone: null,
      reminderOffsets: [15, END_REMINDER, PERSISTENT_REMINDER], rrule: null,
    } as unknown as Task;
    expect(taskRange(record, true).reminderOffsets).toEqual([15, END_REMINDER, PERSISTENT_REMINDER]);
  });

  it.each([
    { startAt: '2026-12-02T02:15:15.000Z', dueAt: null, isAllDay: false, mode: 'block' },
    { startAt: '2026-12-02T02:15:15.000Z', dueAt: '2026-12-02T03:05:00.000Z', isAllDay: false, mode: 'block' },
    { startAt: null, dueAt: '2026-12-02T02:15:15.000Z', isAllDay: false, mode: 'due' },
    { startAt: '2026-12-01', dueAt: '2026-12-03', isAllDay: true, mode: 'block' },
  ] as const)('changes only reminder settings on an existing $mode schedule ($startAt → $dueAt)', ({ mode, ...timing }) => {
    const record = { ...timing, endAt: null, timezone: 'Asia/Shanghai', reminderOffsets: [0], rrule: null } as Task;
    const selection = { ...taskRange(record, mode === 'due'), reminderOffsets: [0, 5] };
    expect(selection.date).not.toBe('');
    expect(timingPatch(selection, mode, record)).toEqual({ reminderOffsets: [0, 5], rrule: null });
  });

  it('keeps a start-only task when rescheduling its time in the drawer', () => {
    const record = { startAt: '2026-12-02T02:15:15.000Z', dueAt: null, endAt: null, isAllDay: false, reminderOffsets: [5], rrule: null } as Task;
    const selection = { ...taskRange(record), startTime: '21:30' };
    expect(timingPatch(selection, 'block', record)).toMatchObject({
      startAt: new Date(`${selection.date}T21:30`).toISOString(), dueAt: null, endAt: null, reminderOffsets: [5],
    });
  });
});
