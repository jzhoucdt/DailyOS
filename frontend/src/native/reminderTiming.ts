import { formatDate, t } from '../i18n';
import type { Task } from '../types/domain';

export interface ReminderTiming {
  startAt: string;
  endAt: string | null;
  isAllDay: boolean;
  timezone: string | null;
}

export function taskReminderTiming(task: Task): ReminderTiming | null {
  const startAt = task.startAt ?? task.dueAt;
  if (!startAt) return null;
  return {
    startAt,
    endAt: task.endAt ?? (task.startAt ? task.dueAt : null) ?? null,
    isAllDay: Boolean(task.isAllDay),
    timezone: task.isAllDay ? task.timezone ?? null : null,
  };
}

const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const pad = (value: number) => String(value).padStart(2, '0');
const clock = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

export function reminderDisplayTime(timing: ReminderTiming): { at: number; timezone?: string } {
  if (timing.isAllDay && dateOnly.test(timing.startAt)) {
    return { at: Date.parse(`${timing.startAt}T00:00`) };
  }
  return { at: Date.parse(timing.startAt), timezone: timing.timezone ?? undefined };
}

function dayNumber(date: Date, zone?: string): number {
  if (zone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric',
      }).formatToParts(date);
      const value = (type: 'year' | 'month' | 'day') => Number(parts.find((part) => part.type === type)?.value);
      return Date.UTC(value('year'), value('month') - 1, value('day'));
    } catch { /* An invalid stored timezone uses the device timezone. */ }
  }
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function dayLabel(day: number, today: number): string {
  const diff = (day - today) / 86_400_000;
  const date = new Date(day);
  return diff === 0 ? t('views.common.today') : diff === 1 ? t('views.common.tomorrow') : diff === -1 ? t('views.common.yesterday')
    : formatDate(date, { timeZone: 'UTC', month: 'short', day: 'numeric' });
}

export function formatReminderTime(timing: ReminderTiming, now = new Date()): string {
  const display = reminderDisplayTime(timing);
  if (!Number.isFinite(display.at)) return '';
  const start = new Date(display.at);
  const today = dayNumber(now, display.timezone);
  const startDay = dayNumber(start, display.timezone);
  const label = dayLabel(startDay, today);
  if (timing.isAllDay) return t('views.reminder.allDay', { date: label });

  const end = timing.endAt ? new Date(timing.endAt) : null;
  const startLabel = `${label}, ${clock(start)}`;
  if (!end || !(end > start)) return startLabel;
  const endDay = dayNumber(end);
  return `${startLabel} - ${endDay === startDay ? '' : `${dayLabel(endDay, today)} `}${clock(end)}`;
}

export function reminderNotificationBody(timing: ReminderTiming | null, body: string): string {
  return [timing && formatReminderTime(timing), body].filter(Boolean).join('\n');
}
