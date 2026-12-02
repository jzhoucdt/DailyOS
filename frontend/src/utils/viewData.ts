import type { DailyFocusStat, FocusLog, Habit, Task } from '../types';
import type { Attachment, FocusSession, Habit as HabitRecord, HabitCheckin, Subtask, Tag, Task as TaskRecord, TaskComment } from '../types/domain';
import { localDateTime, taskDay, tagLabel, timezone } from '../features/tasks/taskData';
import { formatSchedule, parseSchedule } from '../features/habits/habitSchedule';

const dateFormat = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });
const dateHeadline = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
const chineseCalendar = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' });

export const priorities = ['none', 'low', 'medium', 'high'] as const;
export const dayKey = (date: Date) => dateFormat.format(date);
export const formatDay = (date: Date) => dateHeadline.format(date);
export const lunarDay = (date: Date) => chineseCalendar.format(date);

export function shiftDay(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

export function recentDays(now: Date, count: number): Date[] {
  return Array.from({ length: count }, (_, index) => shiftDay(now, index - count + 1));
}

export function toTaskView(
  task: TaskRecord, tags: Tag[], subtasks: Subtask[], comments: TaskComment[], attachments: Attachment[], now: Date,
): Task {
  const dueDate = taskDay(task);
  const dueDay = dueDate ? new Date(dueDate + 'T12:00:00') : null;
  const dueTime = task.isAllDay ? '' : localDateTime(task.dueAt ?? task.startAt).slice(11, 16);
  const tagById = new Map(tags.map((tag) => [tag.id, tag] as const));
  // Keep the task's own tagIds order: the first tag drives its primary color.
  const labels = task.tagIds.flatMap((id) => { const tag = tagById.get(id); return tag ? [tagLabel(tag.name)] : []; });
  return {
    id: task.id, title: task.title, description: task.content ?? '', completed: task.status === 'completed', status: task.status,
    priority: priorities[task.priority], listId: task.projectId ?? 'inbox', dueDate,
    dueLabel: dueDay ? [dueDate === dayKey(now) ? '今天' : formatDay(dueDay), dueTime].filter(Boolean).join(' · ') : '',
    lunarTag: dueDay ? lunarDay(dueDay) : '', tags: labels,
    rrule: task.rrule, reminderOffsets: task.reminderOffsets,
    subtasks: subtasks.filter((item) => item.taskId === task.id).sort((a, b) => a.sortOrder - b.sortOrder)
      .map(({ id, title, isCompleted }) => ({ id, title, completed: isCompleted })),
    comments: comments.filter((item) => item.taskId === task.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(({ id, content, kind, createdAt }) => ({
        id, content, timestamp: new Date(createdAt).toLocaleString('zh-CN'),
        author: kind === 'ai_note' ? 'AI' : kind === 'log' ? '系统' : '我',
        type: kind === 'ai_note' ? 'ai-extract' : kind === 'log' ? 'activity' : 'note',
      })),
    attachments: attachments.filter((item) => item.taskId === task.id).map(({ id, filename, mimeType, sizeBytes }) => ({
      id, name: filename, type: mimeType.startsWith('image/') ? 'image' : mimeType === 'application/pdf' ? 'pdf' : 'doc',
      size: sizeBytes < 1024 ? `${sizeBytes} B` : `${Math.round(sizeBytes / 1024)} KB`,
    })),
  };
}

export function toFocusLogs(sessions: FocusSession[], tasks: TaskRecord[]): FocusLog[] {
  const titles = new Map(tasks.map(({ id, title }) => [id, title]));
  return sessions.filter(({ status, actualSeconds }) => status === 'completed' && actualSeconds >= 60).map((session) => ({
    id: session.id, taskId: session.taskId ?? undefined, taskTitle: titles.get(session.taskId ?? '') ?? '自由专注',
    durationMinutes: session.actualSeconds / 60, mode: session.mode,
    timestamp: session.endedAt ?? session.startedAt, note: session.note ?? undefined,
  })).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export function focusByDay(logs: FocusLog[], days: Date[]): DailyFocusStat[] {
  return days.map((date) => {
    const dayLogs = logs.filter((log) => dayKey(new Date(log.timestamp)) === dayKey(date));
    return {
      day: date.toLocaleDateString('zh-CN', { weekday: 'short' }),
      date: date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }),
      minutes: Math.round(dayLogs.reduce((total, log) => total + log.durationMinutes, 0)),
      sessions: dayLogs.length,
    };
  });
}

export function habitView(habit: HabitRecord, rows: HabitCheckin[], days: Date[]): Habit {
  const weekly = habit.frequency?.type === 'weekly';
  const target = Math.max(1, habit.targetCount);
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.habitId !== habit.id) continue;
    const date = new Date(row.checkinDate + 'T12:00:00');
    const period = dayKey(weekly ? shiftDay(date, -((date.getDay() + 6) % 7)) : date);
    counts.set(period, (counts.get(period) ?? 0) + row.count);
  }
  const today = days.at(-1) ?? new Date();
  const currentPeriod = weekly ? shiftDay(today, -((today.getDay() + 6) % 7)) : today;
  let streak = 0;
  let bestStreak = 0;
  let consecutive = 0;
  let previous = '';
  for (const [day, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    if (count < target) continue;
    consecutive = dayKey(shiftDay(new Date(day + 'T12:00:00'), weekly ? -7 : -1)) === previous ? consecutive + 1 : 1;
    previous = day;
    bestStreak = Math.max(bestStreak, consecutive);
  }
  if ([dayKey(currentPeriod), dayKey(shiftDay(currentPeriod, weekly ? -7 : -1))].includes(previous)) streak = consecutive;
  const currentCount = counts.get(dayKey(currentPeriod)) ?? 0;
  const schedule = parseSchedule(habit.frequency);
  return {
    id: habit.id, name: habit.name, color: habit.colorHex ?? '#2DBE60', streak, bestStreak,
    category: typeof habit.frequency.category === 'string' ? habit.frequency.category : '日常习惯',
    targetLabel: formatSchedule(schedule, target), completedToday: currentCount >= target,
    targetCount: target, reminderTime: habit.reminderTime, icon: habit.icon, archived: Boolean(habit.archivedAt), schedule,
    weekHistory: days.map((date) => rows.some((row) => row.habitId === habit.id && row.checkinDate === dayKey(date) && row.count > 0)),
    note: target > 1 || weekly ? `${weekly ? '本周' : '今天'} ${currentCount} / ${target} 次` : '',
  };
}

export async function habitCheckin(habit: HabitRecord, date: string, existing: HabitCheckin | undefined) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`dailyos:habit-checkin:${habit.id}:${date}`));
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const id = existing?.id ?? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return { id, habitId: habit.id, checkinDate: date, timezone: existing?.timezone ?? timezone, note: existing?.note ?? null };
}
