import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Task } from '../types';
import { emptyTaskRange } from '../features/tasks/taskTiming';
import { END_REMINDER, PERSISTENT_REMINDER } from '../features/tasks/reminderMeta';
import type { DateTimeRangeValue } from './DateTimeRangeSheet';
import { TaskDetailDrawer } from './TaskDetailDrawer';
import { TaskWorkspaceLayout } from './TaskWorkspaceLayout';
import { useI18nStore } from '../i18n';

beforeEach(() => useI18nStore.getState().setLanguage('zh-CN'));
afterEach(() => useI18nStore.getState().setLanguage('system'));

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function makeTask(id: string, title: string): Task {
  return {
    id, title, description: '', completed: false, status: 'todo', priority: 'none', listId: 'inbox',
    dueDate: '', dueLabel: '', lunarTag: '', tags: [], subtasks: [], comments: [], attachments: [],
  };
}

describe('docked task detail panel', () => {
  let container: HTMLElement;
  let root: Root;
  let onClose: Mock<() => void>;

  async function render(task: Task | null, docked = true, blockSchedule?: DateTimeRangeValue) {
    const presentation = docked ? 'docked' : 'mobile';
    await act(async () => root.render(
      <TaskWorkspaceLayout viewport={presentation} selectedTaskId={task?.id ?? null} detail={
        <TaskDetailDrawer task={task} presentation={presentation} onClose={onClose}
          blockSchedule={blockSchedule}
          onUpdateTask={() => {}} onDeleteTask={() => {}} />
      }>
        <div />
      </TaskWorkspaceLayout>,
    ));
  }

  const aside = () => container.querySelector<HTMLElement>('aside[aria-label="任务详情"]');
  const animatedPanel = () => aside()?.querySelector<HTMLElement>('[class*="will-change"]');
  const titleValue = () => container.querySelector<HTMLTextAreaElement>('textarea')?.value;

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    onClose = vi.fn();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  });

  const datedTask = { ...makeTask('a', '任务 A'), dueDate: '2026-12-19', dueLabel: '12月19日周六 · 08:30', lunarTag: '十一月11日' };
  const block = { ...emptyTaskRange, date: datedTask.dueDate, startTime: '08:30', endTime: '10:30' };
  const row = (label: string) => Array.from(container.querySelectorAll('button'))
    .find(button => button.textContent?.startsWith(label));
  const rowText = (label: string) => row(label)?.textContent;

  it.each([
    { locale: 'zh-CN', labels: ['日期', '时间', '提醒'], today: '今天', count: '2 个', change: '更改' },
    { locale: 'en-US', labels: ['Date', 'Time', 'Alert'], today: 'Today', count: '2', change: 'Change' },
  ] as const)('aligns schedule labels, values and the lunar subtitle in $locale', async ({ locale, labels, today, count, change }) => {
    useI18nStore.getState().setLanguage(locale);
    await render({ ...datedTask, dueLabel: `${today} · 08:30` }, true, { ...block, endTime: '12:00', reminderOffsets: [0, 5] });
    const values = [today, '08:30–12:00', count];
    labels.forEach((name, index) => {
      const button = row(name);
      if (!button) throw new Error(`Missing schedule row: ${name}`);
      const [icon, label, value, action] = Array.from(button.children);
      if (!icon || !label || !value || !action) throw new Error(`Missing schedule column: ${name}`);
      expect(button.classList.contains('flex')).toBe(true);
      expect(icon.tagName).toBe('svg');
      expect(icon.classList.contains('w-4')).toBe(true);
      expect(label.textContent).toBe(name);
      expect(Array.from(label.classList)).toEqual(expect.arrayContaining([
        'w-12', 'shrink-0', 'whitespace-nowrap', 'text-sm', 'text-[color:var(--text-secondary)]',
      ]));
      expect(Array.from(value.classList)).toEqual(expect.arrayContaining(['flex-1', 'text-sm']));
      expect(value.firstChild?.textContent).toBe(values[index]);
      if (index === 0) {
        expect(value.firstElementChild?.textContent).toBe(datedTask.lunarTag);
        expect(value.firstElementChild?.classList.contains('block')).toBe(true);
      }
      expect(action.textContent).toBe(change);
    });
  });

  it.each([
    { offsets: [], value: '无' },
    { offsets: [0], value: '准时' },
    { offsets: [15], value: '提前 15 分钟' },
    { offsets: [60], value: '提前 1 小时' },
    { offsets: [1440], value: '提前 1 天' },
    { offsets: [0, END_REMINDER, PERSISTENT_REMINDER], value: '2 个（持续）' },
  ])('shows the reminder value $value without repeating the label', async ({ offsets, value }) => {
    await render(datedTask, true, { ...block, reminderOffsets: offsets });
    expect(rowText('提醒')).toBe(`提醒${value}更改`);
  });

  it('shows the date and lunar subtitle once above a same-day time range', async () => {
    await render(datedTask, true, block);
    expect(rowText('日期')).toBe('日期12月19日周六十一月11日更改');
    expect(rowText('时间')).toBe('时间08:30–10:30更改');
  });

  it('uses the English labels and preserves a relative day', async () => {
    useI18nStore.getState().setLanguage('en-US');
    await render({ ...datedTask, dueLabel: 'Today · 08:30', lunarTag: '' }, true, block);
    expect(rowText('Date')).toBe('DateTodayChange');
    expect(rowText('Time')).toBe('Time08:30–10:30Change');
    expect(rowText('Alert')).toBe('AlertNoneChange');
  });

  it('keeps the due time and empty time placeholder without a block', async () => {
    await render(datedTask, true, emptyTaskRange);
    expect(rowText('日期')).toBe('日期12月19日周六 · 08:30十一月11日更改');
    expect(rowText('时间')).toBe('时间无更改');
  });

  it('shows both dates for an overnight block', async () => {
    await render(datedTask, true, { ...block, startTime: '23:00', endDate: '2026-12-20', endTime: '01:00' });
    expect(rowText('日期')).toBe('日期12月19日周六十一月11日更改');
    expect(rowText('时间')).toBe('时间12/19 · 23:00–12/20 01:00更改');
  });

  it('keeps the full due label and date prefix on different days', async () => {
    await render(datedTask, true, { ...block, date: '2026-12-20' });
    expect(rowText('日期')).toBe('日期12月19日周六 · 08:30十一月11日更改');
    expect(rowText('时间')).toBe('时间12/20 · 08:30–10:30更改');
  });

  it('renders a fixed-width column so content never re-wraps while the panel animates', async () => {
    await render(makeTask('a', '任务 A'));
    expect(aside()?.parentElement?.classList.contains('task-workspace-docked')).toBe(true);
    expect(animatedPanel()?.classList.contains('w-full')).toBe(true);
    expect(animatedPanel()?.classList.contains('overflow-hidden')).toBe(true);
    expect(titleValue()).toBe('任务 A');
  });

  it('swaps content between tasks without remounting the column', async () => {
    await render(makeTask('a', '任务 A'));
    const first = animatedPanel();
    expect(first).toBeTruthy();
    await render(makeTask('b', '任务 B'));
    expect(animatedPanel()).toBe(first);
    expect(titleValue()).toBe('任务 B');
  });

  it('does not render an empty column when no task is selected', async () => {
    await render(null);
    expect(aside()).toBeNull();
    expect(container.querySelector('.task-workspace')?.classList.contains('task-workspace-docked')).toBe(false);
  });

  it('keeps the last task visible while the panel animates out, then collapses the column', async () => {
    await render(makeTask('a', '任务 A'));
    await render(null);
    expect(aside()).not.toBeNull();
    expect(titleValue()).toBe('任务 A');
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(aside()).toBeNull();
    expect(container.querySelector('.task-workspace')?.classList.contains('task-workspace-docked')).toBe(false);
  });

  it('reopens the column with the newly selected task after it collapsed', async () => {
    await render(makeTask('a', '任务 A'));
    await render(null);
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(aside()).toBeNull();
    await render(makeTask('b', '任务 B'));
    expect(aside()).not.toBeNull();
    expect(titleValue()).toBe('任务 B');
  });

  it('closes on Escape', async () => {
    await render(makeTask('a', '任务 A'));
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close on Escape when another handler already consumed the key', async () => {
    await render(makeTask('a', '任务 A'));
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    onClose.mockClear();
    const consumed = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    consumed.preventDefault();
    await act(async () => { document.dispatchEvent(consumed); });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('uses the bottom sheet instead of the docked column on narrow screens', async () => {
    await render(makeTask('a', '任务 A'), false);
    expect(aside()).toBeNull();
  });
});
