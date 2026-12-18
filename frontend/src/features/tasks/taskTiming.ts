import { formatDate, t } from '../../i18n';
import type { DateTimeRangeValue } from '../../components/DateTimeRangeSheet';
import type { Task as TaskView } from '../../types';
import type { Task } from '../../types/domain';
import { localDateTime, taskDay, timezone, toIso } from './taskData';
import { DEFAULT_NEW_TASK_REMINDER_OFFSETS } from './reminderMeta';

export const emptyTaskRange: DateTimeRangeValue = { date: '', startTime: '', endTime: '', reminderOffsets: [], rrule: null };

/**
 * Seed a new-task schedule with the default reminders. Without a time anchor (no date)
 * reminders stay empty, so we never persist "has reminders but no time" dirty data.
 */
export function defaultNewTaskRange(base: DateTimeRangeValue): DateTimeRangeValue {
  const hasAnchor = Boolean(base.date);
  return { ...base, reminderOffsets: hasAnchor ? [...DEFAULT_NEW_TASK_REMINDER_OFFSETS] : [] };
}
export function taskRange(task: Task, due = false): DateTimeRangeValue {
  const start = localDateTime(due ? task.dueAt : task.startAt, task.isAllDay ? task.timezone ?? timezone : timezone);
  const end = due ? '' : localDateTime(task.endAt);
  const date = start.slice(0, 10);
  return { date, startTime: task.isAllDay ? '' : start.slice(11, 16), endTime: task.isAllDay ? '' : end.slice(11, 16), endDate: end && end.slice(0, 10) !== date ? end.slice(0, 10) : undefined, reminderOffsets: task.reminderOffsets ?? [], rrule: task.rrule };
}
export function formatTaskRange(range: DateTimeRangeValue, empty = t('tasks.date')): string {
  if (!range.date) return empty;
  const displayDay = (value: string) => formatDate(new Date(`${value}T12:00:00`), { month: 'numeric', day: 'numeric' });
  const day = displayDay(range.date);
  const endDay = range.endDate && range.endDate !== range.date ? `${displayDay(range.endDate)} ` : '';
  return range.endTime ? `${day} · ${range.startTime}–${endDay}${range.endTime}` : range.startTime ? `${day} · ${range.startTime}` : day;
}
export function formatTaskDetailTiming(
  { dueDate, dueLabel }: Pick<TaskView, 'dueDate' | 'dueLabel'>,
  block: DateTimeRangeValue = emptyTaskRange,
) {
  const hasRange = Boolean(block.date && block.startTime && block.endTime);
  const sameStartDay = hasRange && Boolean(dueLabel) && dueDate === block.date;
  const sameDayRange = sameStartDay && (!block.endDate || block.endDate === block.date);
  return {
    dateLabel: sameStartDay ? dueLabel.replace(/ · \d{2}:\d{2}$/, '') : dueLabel || t('tasks.noDate'),
    timeLabel: sameDayRange ? `${block.startTime}–${block.endTime}` : formatTaskRange(block, t('tasks.none')),
  };
}
export function timingPatch(range: DateTimeRangeValue, mode: 'due' | 'block' | 'create', task?: Task): Partial<Task> {
  if (task && mode !== 'create') {
    const existing = taskRange(task, mode === 'due');
    if (range.date === existing.date && range.startTime === existing.startTime
      && range.endTime === existing.endTime && range.endDate === existing.endDate) {
      return { reminderOffsets: range.reminderOffsets, rrule: range.rrule };
    }
  }
  const dueAt = range.date ? toIso(range.startTime ? `${range.date}T${range.startTime}` : range.date) : null;
  const startAt = range.startTime ? dueAt : null;
  let endDay = range.endDate || range.date;
  if (endDay === range.date && range.endTime && range.endTime < range.startTime) {
    const next = new Date(`${range.date}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1); endDay = next.toISOString().slice(0, 10);
  }
  const endAt = startAt && range.endTime ? toIso(`${endDay}T${range.endTime}`) : null;
  // A new task without any time anchor must not carry reminders; keep the field explicit ([]) rather than omitting it.
  const hasAnchor = Boolean(dueAt || startAt);
  const reminderOffsets = mode === 'create' && !hasAnchor ? [] : range.reminderOffsets;
  const meta = { reminderOffsets, rrule: range.rrule, timezone };
  if (mode === 'due') return { ...meta, dueAt, isAllDay: Boolean(dueAt && !startAt && !task?.startAt) };
  if (mode === 'create') return { ...meta, dueAt, startAt, endAt, isAllDay: Boolean(dueAt && !startAt) };
  const followsBlock = task?.startAt === task?.dueAt;
  return { ...meta, dueAt: followsBlock ? dueAt : task?.dueAt ?? null, startAt, endAt, isAllDay: Boolean(!startAt && task?.isAllDay) };
}
export function rescheduleTaskDay(task: Task, day: string): Partial<Task> {
  const source = taskDay(task);
  if (!source) return { dueAt: toIso(day) };
  const amount = Math.round((Date.parse(day) - Date.parse(source)) / 86_400_000);
  const timeZone = task.isAllDay ? task.timezone ?? timezone : timezone;
  const shifted = (iso: string | null) => {
    if (!iso) return iso;
    const local = localDateTime(iso, timeZone);
    if (!local) return iso;
    const date = new Date(`${local.slice(0, 10)}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + amount);
    const newDay = date.toISOString().slice(0, 10);
    if (local.length === 10) return newDay;
    const newLocal = `${newDay}${local.slice(10)}`;
    const targetMinute = Date.parse(`${newLocal}Z`);
    const originalTime = Date.parse(iso);
    const subMinute = ((originalTime % 60_000) + 60_000) % 60_000;
    if (timeZone === timezone) {
      const newTime = new Date(newLocal).getTime();
      return new Date(newTime + subMinute).toISOString();
    }
    const estimate = originalTime + amount * 86_400_000;
    const estimateLocal = Date.parse(`${localDateTime(new Date(estimate).toISOString(), timeZone)}Z`);
    return new Date(estimate + targetMinute - estimateLocal).toISOString();
  };
  return { startAt: shifted(task.startAt), endAt: shifted(task.endAt), dueAt: shifted(task.dueAt) };
}
