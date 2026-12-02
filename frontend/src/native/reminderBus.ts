import type { ReminderTiming } from './reminderTiming';

/** In-app reminder cards: the foreground scheduler pushes here, App renders the floating card. */
export interface ReminderCard { key: string; taskId: string; title: string; body: string; at: number; persistent: boolean; timing?: ReminderTiming }

let cards: ReminderCard[] = [];
const listeners = new Set<() => void>();
const snoozeTimers = new Map<string, { taskId: string; timer: ReturnType<typeof setTimeout> }>();
const emit = () => listeners.forEach((listener) => listener());

export const subscribeReminderCards = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const getReminderCards = (): ReminderCard[] => cards;

export function pushReminderCard(card: ReminderCard): void {
  if (cards.some((item) => item.key === card.key)) return;
  cards = [...cards, card];
  emit();
}

export function dismissReminderCard(key: string): void {
  if (!cards.some((item) => item.key === key)) return;
  cards = cards.filter((item) => item.key !== key);
  emit();
}

/** Hides the card now and shows it again after the chosen delay. */
export function snoozeReminderCard(card: ReminderCard, minutes: number): void {
  dismissReminderCard(card.key);
  clearTimeout(snoozeTimers.get(card.key)?.timer);
  const timer = setTimeout(() => {
    snoozeTimers.delete(card.key);
    pushReminderCard(card);
  }, minutes * 60_000);
  snoozeTimers.set(card.key, { taskId: card.taskId, timer });
}

/** Drops visible and snoozed cards of a task. */
export function clearReminderCardsForTask(taskId: string): void {
  for (const [key, snooze] of snoozeTimers) {
    if (snooze.taskId !== taskId) continue;
    clearTimeout(snooze.timer);
    snoozeTimers.delete(key);
  }
  for (const card of cards.filter((item) => item.taskId === taskId)) {
    dismissReminderCard(card.key);
  }
}

export const canShowReminderCard = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'visible';
