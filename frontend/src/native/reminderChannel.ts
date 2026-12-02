import type { MainWindowState } from './tauriBridge';

/** User preference for desktop reminder presentation. */
export type ReminderStyle = 'card' | 'toast';

/** Where a reminder lands after the foreground/background decision. */
export type ReminderChannel = 'app-card' | 'desktop-card' | 'system-toast' | 'web';

/**
 * Decide how a reminder should be delivered.
 *
 * - Non-desktop runtimes keep the existing web path: in-app card while the
 *   page is visible, otherwise the web notification.
 * - Desktop always uses the self-drawn card window, even when the main window
 *   is focused; the in-app card is intentionally not shown on desktop.
 * - `toast` style only applies when the user explicitly picked system notifications.
 */
export function decideReminderChannel(options: {
  desktop: boolean;
  style: ReminderStyle;
  state?: MainWindowState;
  documentVisible?: boolean;
}): ReminderChannel {
  if (!options.desktop) return options.documentVisible ? 'app-card' : 'web';
  if (options.style === 'toast') return 'system-toast';
  return 'desktop-card';
}

/** The desktop reminder window stacks at most this many cards; the rest fold into a "+N" badge. */
export const MAX_DESKTOP_REMINDER_CARDS = 3;

export function splitVisibleCards<T extends { id: string }>(cards: T[]): { visible: T[]; overflow: number } {
  return {
    visible: cards.slice(0, MAX_DESKTOP_REMINDER_CARDS),
    overflow: Math.max(0, cards.length - MAX_DESKTOP_REMINDER_CARDS),
  };
}
