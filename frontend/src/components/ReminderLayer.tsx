import { AnimatePresence } from 'motion/react';
import { useEffect, useSyncExternalStore } from 'react';
import {
  clearReminderCardsForTask, dismissReminderCard, getReminderCards, snoozeReminderCard, subscribeReminderCards,
} from '../native/reminderBus';
import { taskReminderTiming } from '../native/reminderTiming';
import { upsertEntity, useEntities } from '../runtime';
import { ReminderToastCard } from './ReminderToastCard';

/** Renders the oldest pending reminder as the floating reminder card; the rest queue behind it. */
export function ReminderLayer({ onFocus }: { onFocus: (taskId: string) => void }) {
  const cards = useSyncExternalStore(subscribeReminderCards, getReminderCards, getReminderCards);
  const tasks = useEntities('task');
  const card = cards[0];
  const task = card ? tasks.find((item) => item.id === card.taskId) : undefined;
  const timing = card?.timing ?? (task ? taskReminderTiming(task) ?? undefined : undefined);

  useEffect(() => {
    for (const item of cards) {
      const live = tasks.find((entry) => entry.id === item.taskId);
      if (tasks.length && (!live || live.status !== 'todo')) clearReminderCardsForTask(item.taskId);
    }
  }, [cards, tasks]);

  const complete = () => {
    if (!card) return;
    const { taskId } = card;
    clearReminderCardsForTask(taskId);
    void upsertEntity('task', taskId, { status: 'completed', completedAt: new Date().toISOString() })
      .catch((error: unknown) => console.error('DailyOS reminder complete failed', error));
  };

  return <AnimatePresence>
    {card && <ReminderToastCard key={card.key} card={{ ...card, timing }} queued={cards.length - 1}
      info={{ repeats: Boolean(task?.rrule) }}
      onFocus={() => { const { taskId } = card; clearReminderCardsForTask(taskId); onFocus(taskId); }}
      onComplete={complete}
      onSnooze={(minutes) => snoozeReminderCard(card, minutes)}
      onClose={() => dismissReminderCard(card.key)} />}
  </AnimatePresence>;
}
