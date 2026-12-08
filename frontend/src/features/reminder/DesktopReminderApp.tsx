import { AnimatePresence } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ReminderToastCard } from '../../components/ReminderToastCard';
import type { ReminderCard } from '../../native/reminderBus';
import { splitVisibleCards } from '../../native/reminderChannel';
import { ThemeProvider } from '../../theme/ThemeProvider';
import {
  dismissDesktopReminderCard, listDesktopReminderCards, onReminderCardDismiss, onReminderCardUpsert,
  reminderCardAction, setReminderWindowHeight, type ReminderCardAction, type ReminderCardPayload,
} from '../../native/tauriBridge';

/** How long a card stays up before auto-dismissing; hover pauses the countdown. */
export const REMINDER_CARD_TTL_MS = 30_000;

function upsertCard(list: ReminderCardPayload[], card: ReminderCardPayload): ReminderCardPayload[] {
  const index = list.findIndex((item) => item.id === card.id);
  if (index >= 0) {
    const next = [...list];
    next[index] = card;
    return next;
  }
  return [...list, card];
}

/** Counts down to an auto-dismiss; pauses while hovered and resumes with the remaining time. */
function useCountdownDismiss(delay: number, paused: boolean, onExpire: () => void): void {
  const remaining = useRef(delay);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    if (paused) return;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => onExpireRef.current(), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt));
    };
  }, [paused]);
}

function payloadToCard(payload: ReminderCardPayload): ReminderCard {
  const parsed = Date.parse(payload.dueAt ?? '');
  return {
    key: payload.id,
    taskId: payload.taskId,
    title: payload.title,
    body: payload.body,
    at: Number.isNaN(parsed) ? Date.now() : parsed,
    persistent: false,
    timing: payload.timing ?? undefined,
  };
}

interface CardProps {
  payload: ReminderCardPayload;
  hovered: boolean;
  queued: number;
  onAction: (action: ReminderCardAction) => void;
  onClose: () => void;
}

function DesktopReminderCard({ payload, hovered, queued, onAction, onClose }: CardProps) {
  const card = useMemo(() => payloadToCard(payload), [payload]);
  useCountdownDismiss(REMINDER_CARD_TTL_MS, hovered, onClose);

  return <ReminderToastCard
    inline
    card={card}
    info={{ repeats: false }}
    queued={queued}
    onFocus={() => onAction('open')}
    onComplete={() => onAction('complete')}
    onSnooze={() => onAction('snooze')}
    onClose={onClose} />;
}

/**
 * Self-drawn desktop reminder window. Reads the Rust-hosted card list on mount,
 * subscribes to upsert/dismiss events, stacks up to three cards and folds the
 * rest into a "+N" badge. Actions go back through the Tauri command channel.
 */
export function DesktopReminderApp() {
  const [cards, setCards] = useState<ReminderCardPayload[]>([]);
  const [hovered, setHovered] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const heightUpdate = useRef(Promise.resolve());

  useEffect(() => {
    let alive = true;
    let ready = false;
    let buffering = false;
    const stops: (() => void)[] = [];
    const pending: ((list: ReminderCardPayload[]) => ReminderCardPayload[])[] = [];
    const update = (change: (list: ReminderCardPayload[]) => ReminderCardPayload[]) => {
      if (!alive) return;
      if (ready) setCards(change);
      else if (buffering) pending.push(change);
    };
    const track = (stop: () => void) => {
      if (alive) stops.push(stop);
      else stop();
    };

    // Subscribe before reading the queue, then replay changes received while the snapshot was in flight.
    void Promise.allSettled([
      onReminderCardUpsert((card) => update((list) => upsertCard(list, card))).then(track),
      onReminderCardDismiss(({ id }) => update((list) => list.filter((item) => item.id !== id))).then(track),
    ]).then(async () => {
      if (!alive) return;
      // Both listeners are installed before the snapshot. Events during the snapshot
      // are replayed after it so a dismissal cannot be resurrected by stale state.
      buffering = true;
      const initial = await listDesktopReminderCards().catch(() => undefined);
      if (!alive) return;
      setCards(pending.reduce((list, change) => change(list), initial ?? []));
      pending.length = 0;
      ready = true;
    });
    return () => { alive = false; stops.forEach((stop) => stop()); };
  }, []);

  const { visible, overflow } = splitVisibleCards(cards);
  const cardCount = cards.length;

  // The stack has its own content height. Exit animations stay in the layout until they finish.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !cardCount) return;
    let active = true;
    let latestHeight = 0;
    const report = () => {
      const height = root.offsetHeight;
      if (height <= 0 || height === latestHeight) return;
      latestHeight = height;
      heightUpdate.current = heightUpdate.current.then(async () => {
        if (active && height === latestHeight) await setReminderWindowHeight(height, cardCount);
      }).catch(() => undefined);
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(root);
    return () => { active = false; observer.disconnect(); };
  }, [cardCount]);

  const runAction = (payload: ReminderCardPayload, action: ReminderCardAction) => {
    void reminderCardAction(payload.id, payload.taskId, action)
      .catch((error: unknown) => console.error('DailyOS reminder card action failed', error));
  };
  const closeCard = (id: string) => {
    void dismissDesktopReminderCard(id)
      .catch((error: unknown) => console.error('DailyOS reminder card dismiss failed', error));
  };

  return <ThemeProvider>
    <div
      ref={rootRef}
      className="fixed inset-x-0 bottom-0 flex flex-col items-end gap-3 p-6"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}>
      <AnimatePresence>
        {visible.map((payload) => (
          <DesktopReminderCard
            key={payload.id}
            payload={payload}
            hovered={hovered}
            queued={overflow}
            onAction={(action) => runAction(payload, action)}
            onClose={() => closeCard(payload.id)} />
        ))}
      </AnimatePresence>
      {overflow > 0 && <div className="self-end rounded-full bg-[#17181B] dark:bg-slate-700/80 px-2.5 py-1 text-11 text-white">+{overflow}</div>}
    </div>
  </ThemeProvider>;
}
