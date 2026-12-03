import { t } from '../i18n';
import type { Task } from '../types/domain';
import { splitReminderOffsets } from '../features/tasks/reminderMeta';
import { cancelTaskNotification, scheduleTaskNotification } from './androidBridge';
import { pushReminderCard } from './reminderBus';
import {
  showDesktopReminderCard, showDesktopTaskReminder,
} from './tauriBridge';
import { decideReminderChannel, type ReminderStyle } from './reminderChannel';
import { setReminderDiagnostic } from './reminderDiagnostics';
import { reminderDisplayTime, reminderNotificationBody, taskReminderTiming, type ReminderTiming } from './reminderTiming';
import { deliverWebTaskReminder } from './webNotifications';

type Reminder = { id: string; taskId: string; title: string; body: string; at: number; version: number; persistent: boolean; timing: ReminderTiming };
const reminderKey = 'dailyos-android-reminders';
const maxDelay = 2_147_483_647;
let androidReconciliation: Promise<void> = Promise.resolve();

function reasonFrom(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function taskReminders(tasks: Task[], now = Date.now()): Reminder[] {
  return tasks.flatMap((task) => {
    const timing = taskReminderTiming(task);
    if (task.status !== 'todo' || !timing) return [];
    const anchor = Date.parse(timing.startAt);
    const { offsets: custom, atEnd, persistent } = splitReminderOffsets(task.reminderOffsets);
    const offsets = custom.length || atEnd ? custom : task.isAllDay ? [] : [0];
    const slots = offsets.map((offset) => ({ id: `${task.id}:${offset}`, at: anchor - offset * 60_000 }));
    if (atEnd) slots.push({ id: `${task.id}:end`, at: Date.parse(timing.endAt ?? timing.startAt) });
    return slots.flatMap(({ id, at }) => Number.isFinite(at) && at > now ? [{
      id, taskId: task.id, title: task.title,
      body: task.content ?? '', at, version: task.version, persistent, timing,
    }] : []);
  });
}

export function reconcileAndroidReminders(reminders: Reminder[]): Promise<void> {
  const result = androidReconciliation.then(() => updateAndroidReminders(reminders));
  androidReconciliation = result.catch(() => undefined);
  return result;
}

async function updateAndroidReminders(reminders: Reminder[]): Promise<void> {
  const previous = JSON.parse(localStorage.getItem(reminderKey) ?? '{}') as Record<string, string>;
  const nextIds = new Set(reminders.map(({ id }) => id));
  const save = () => localStorage.setItem(reminderKey, JSON.stringify(previous));
  const cancel = async (id: string) => {
    await cancelTaskNotification(id);
    delete previous[id];
    save();
  };
  for (const id of Object.keys(previous)) {
    if (!nextIds.has(id)) await cancel(id);
  }
  for (const { timing, ...reminder } of reminders) {
    const display = reminderDisplayTime(timing);
    const payload = {
      ...reminder,
      displayAt: Number.isFinite(display.at) ? display.at : reminder.at,
      isAllDay: timing.isAllDay,
      displayTimezone: display.timezone,
    };
    const signature = JSON.stringify(payload);
    if (signature === previous[reminder.id]) continue;
    if (reminder.at <= Date.now()) {
      if (previous[reminder.id]) await cancel(reminder.id);
      continue;
    }
    await scheduleTaskNotification(payload);
    previous[reminder.id] = signature;
    save();
  }
}

/** Retry the desktop card once and allow the native toast fallback on that attempt. */
export async function deliverReminder(reminder: Reminder, desktop: boolean, style: ReminderStyle): Promise<void> {
  const { id, taskId, title, body, at, persistent, timing } = reminder;
  const key = `${id}:${at}`;
  const documentVisible = typeof document !== 'undefined' && document.visibilityState === 'visible';
  const channel = decideReminderChannel({ desktop, style, state: undefined, documentVisible });

  if (channel === 'web') {
    await deliverWebTaskReminder(key, title, reminderNotificationBody(timing, body));
    return;
  }
  if (channel === 'system-toast') {
    await showDesktopTaskReminder(taskId, title, reminderNotificationBody(timing, body));
    return;
  }
  if (channel === 'app-card') {
    pushReminderCard({ key, taskId, title, body, at, persistent, timing });
    return;
  }

  const attempt = (fallbackBody?: string) => showDesktopReminderCard(
    { id: key, taskId, title, body, dueAt: new Date(at).toISOString(), timing }, fallbackBody,
  )
    .catch((error: unknown) => ({ fallback: true as const, reason: reasonFrom(error) }));

  let result: { fallback: boolean; reason?: string } | undefined = await attempt();
  if (!result || result.fallback) result = await attempt(reminderNotificationBody(timing, body));

  if (!result || result.fallback) {
    const reason = result?.reason || t('views.reminder.nativeWindowFailed');
    console.error('DailyOS self-drawn reminder window unavailable:', reason);
    setReminderDiagnostic(reason);
    return;
  }
  setReminderDiagnostic(null);
}

export function scheduleForegroundReminders(reminders: Reminder[], desktop: boolean, style: ReminderStyle = 'card'): () => void {
  const timers = reminders.map((reminder) => {
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      const remaining = reminder.at - Date.now();
      if (remaining > 0) {
        timer = setTimeout(next, Math.min(remaining, maxDelay));
        return;
      }
      void deliverReminder(reminder, desktop, style).catch((error: unknown) => console.error('DailyOS reminder delivery failed', error));
    };
    next();
    return () => clearTimeout(timer);
  });
  return () => timers.forEach((clear) => clear());
}
