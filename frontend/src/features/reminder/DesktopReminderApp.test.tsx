import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import { DesktopReminderApp } from './DesktopReminderApp';
import { listDesktopReminderCards } from '../../native/tauriBridge';

vi.mock('../../native/tauriBridge', () => ({
  listDesktopReminderCards: vi.fn(),
  onReminderCardUpsert: async () => () => undefined,
  onReminderCardDismiss: async () => () => undefined,
}));

it('uses the task schedule for a desktop card even when the reminder fires earlier', async () => {
  const previousLanguage = useI18nStore.getState().preference;
  useI18nStore.getState().setLanguage('zh-CN');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T21:10:00'));
  const iso = (time: string) => new Date(`2026-12-02T${time}:00`).toISOString();
  vi.mocked(listDesktopReminderCards).mockResolvedValue([{
    id: 'task:5', taskId: 'task', title: '固体与半导体物理基础', body: '', dueAt: iso('21:10'),
    timing: { startAt: iso('21:15'), endAt: iso('22:05'), isAllDay: false, timezone: null },
  }]);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () => root.render(<DesktopReminderApp />));
    const card = container.querySelector('[role="alertdialog"]');
    expect(card?.textContent).toContain('今天, 21:15 - 22:05');
    expect(card?.textContent).not.toContain('21:10');
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useI18nStore.getState().setLanguage(previousLanguage);
  }
});
