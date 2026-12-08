import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import { DesktopReminderApp, REMINDER_CARD_TTL_MS } from './DesktopReminderApp';
import {
  dismissDesktopReminderCard, listDesktopReminderCards, onReminderCardDismiss, onReminderCardUpsert,
  reminderCardAction, setReminderWindowHeight, type ReminderCardPayload,
} from '../../native/tauriBridge';

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('../../native/tauriBridge', () => ({
  dismissDesktopReminderCard: vi.fn(),
  listDesktopReminderCards: vi.fn(),
  onReminderCardDismiss: vi.fn(),
  onReminderCardUpsert: vi.fn(),
  reminderCardAction: vi.fn(),
  setReminderWindowHeight: vi.fn(async () => undefined),
}));

const firstCard: ReminderCardPayload = {
  id: 'task:15', taskId: 'task', title: 'First reminder', body: '', dueAt: null,
};
const secondCard: ReminderCardPayload = {
  id: 'task:5', taskId: 'task', title: 'Second reminder', body: '', dueAt: null,
};

let previousLanguage: ReturnType<typeof useI18nStore.getState>['preference'];
let publishCard: (card: ReminderCardPayload) => void;
let publishDismiss: (event: { id: string }) => void;

beforeEach(() => {
  previousLanguage = useI18nStore.getState().preference;
  useI18nStore.getState().setLanguage('en-US');
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.mocked(listDesktopReminderCards).mockResolvedValue([firstCard, secondCard]);
  vi.mocked(onReminderCardUpsert).mockImplementation(async (listener) => {
    publishCard = listener;
    return () => undefined;
  });
  vi.mocked(onReminderCardDismiss).mockImplementation(async (listener) => {
    publishDismiss = listener;
    return () => undefined;
  });
  vi.mocked(dismissDesktopReminderCard).mockResolvedValue(undefined);
  vi.mocked(reminderCardAction).mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useI18nStore.getState().setLanguage(previousLanguage);
});

it('uses the task schedule for a desktop card even when the reminder fires earlier', async () => {
  useI18nStore.getState().setLanguage('zh-CN');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T21:10:00'));
  const iso = (time: string) => new Date(`2026-12-02T${time}:00`).toISOString();
  vi.mocked(listDesktopReminderCards).mockResolvedValue([{
    id: 'task:5', taskId: 'task', title: '固体与半导体物理基础', body: '', dueAt: iso('21:10'),
    timing: { startAt: iso('21:15'), endAt: iso('22:05'), isAllDay: false, timezone: null },
  }]);
  render(<DesktopReminderApp />);
  const card = await screen.findByRole('alertdialog');
  expect(card.textContent).toContain('今天, 21:15 - 22:05');
  expect(card.textContent).not.toContain('21:10');
});

it.each([
  { action: 'close', button: 'Close reminder' },
  { action: 'complete', button: 'Done' },
  { action: 'snooze', button: 'Snooze' },
  { action: 'open', button: firstCard.title },
] as const)('$action removes only the selected desktop reminder', async ({ action, button }) => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.querySelectorAll('[role="alertdialog"]').length * 150;
  });
  render(<DesktopReminderApp />);
  const first = await screen.findByRole('alertdialog', { name: `Task reminder: ${firstCard.title}` });
  const second = screen.getByRole('alertdialog', { name: `Task reminder: ${secondCard.title}` });
  expect(screen.getAllByRole('alertdialog')).toHaveLength(2);
  await waitFor(() => expect(setReminderWindowHeight).toHaveBeenLastCalledWith(300, 2));

  fireEvent.click(within(first).getByRole('button', { name: button }));
  if (action === 'snooze') {
    expect(screen.getAllByRole('alertdialog')).toHaveLength(2);
    fireEvent.click(within(first).getByRole('menuitem', { name: 'In 15 minutes' }));
  }

  if (action === 'close') {
    expect(dismissDesktopReminderCard).toHaveBeenCalledExactlyOnceWith(firstCard.id);
    expect(reminderCardAction).not.toHaveBeenCalled();
  } else {
    expect(reminderCardAction).toHaveBeenCalledExactlyOnceWith(firstCard.id, firstCard.taskId, action);
    expect(dismissDesktopReminderCard).not.toHaveBeenCalled();
  }

  await act(async () => publishDismiss({ id: firstCard.id }));
  expect(screen.getAllByRole('alertdialog')).toEqual([second]);
  expect(second.textContent).toContain(secondCard.title);
  expect(setReminderWindowHeight).toHaveBeenLastCalledWith(150, 1);

  fireEvent.click(within(second).getByRole('button', { name: 'Close reminder' }));
  expect(dismissDesktopReminderCard).toHaveBeenLastCalledWith(secondCard.id);
  await act(async () => publishDismiss({ id: secondCard.id }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(setReminderWindowHeight).toHaveBeenCalledTimes(2);
});

it('applies card events received before the desktop reminder snapshot resolves', async () => {
  let resolveSnapshot!: (cards: ReminderCardPayload[]) => void;
  vi.mocked(listDesktopReminderCards).mockReturnValue(new Promise((resolve) => {
    resolveSnapshot = resolve;
  }));
  render(<DesktopReminderApp />);
  await act(async () => undefined);

  await act(async () => {
    publishDismiss({ id: firstCard.id });
    publishCard({ ...secondCard, title: 'Updated reminder' });
    resolveSnapshot([firstCard, secondCard]);
  });

  expect(screen.getAllByRole('alertdialog').map((card) => card.getAttribute('aria-label')))
    .toEqual(['Task reminder: Updated reminder']);
});

it('uses the queue snapshot for changes before both desktop listeners are registered', async () => {
  let finishDismissRegistration!: (stop: () => void) => void;
  vi.mocked(onReminderCardDismiss).mockReturnValueOnce(new Promise((resolve) => {
    finishDismissRegistration = resolve;
  }));
  vi.mocked(listDesktopReminderCards).mockResolvedValue([secondCard]);
  render(<DesktopReminderApp />);
  await act(async () => undefined);
  expect(listDesktopReminderCards).not.toHaveBeenCalled();

  await act(async () => {
    publishCard(firstCard);
    // The first card was dismissed before the dismiss listener registered.
    finishDismissRegistration(() => undefined);
  });

  expect(screen.getAllByRole('alertdialog').map((card) => card.getAttribute('aria-label')))
    .toEqual([`Task reminder: ${secondCard.title}`]);
});

it('gives a reminder added while the stack is hovered its full timeout after leaving', async () => {
  vi.useFakeTimers();
  vi.mocked(listDesktopReminderCards).mockResolvedValue([firstCard]);
  const { container } = render(<DesktopReminderApp />);
  await act(async () => undefined);
  const first = screen.getByRole('alertdialog');

  act(() => vi.advanceTimersByTime(10_000));
  fireEvent.mouseEnter(first);
  act(() => publishCard(secondCard));
  const second = screen.getByRole('alertdialog', { name: `Task reminder: ${secondCard.title}` });
  act(() => vi.advanceTimersByTime(REMINDER_CARD_TTL_MS));
  expect(dismissDesktopReminderCard).not.toHaveBeenCalled();

  fireEvent.mouseLeave(first, { relatedTarget: container });
  act(() => vi.advanceTimersByTime(REMINDER_CARD_TTL_MS - 10_000));
  expect(dismissDesktopReminderCard).toHaveBeenCalledExactlyOnceWith(firstCard.id);
  act(() => publishDismiss({ id: firstCard.id }));
  expect(screen.getAllByRole('alertdialog')).toEqual([second]);

  act(() => vi.advanceTimersByTime(9_999));
  expect(dismissDesktopReminderCard).toHaveBeenCalledTimes(1);
  act(() => vi.advanceTimersByTime(1));
  expect(dismissDesktopReminderCard).toHaveBeenLastCalledWith(secondCard.id);
});
