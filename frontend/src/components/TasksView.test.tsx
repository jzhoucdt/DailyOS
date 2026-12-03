import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types/domain';
import { currentDate, taskDay, toIso } from '../features/tasks/taskData';
import { rescheduleTaskDay } from '../features/tasks/taskTiming';
import { toTaskView } from '../utils/viewData';
import { TasksView } from './TasksView';
import type { DateTimeRangeValue } from './DateTimeRangeSheet';
import { useI18nStore } from '../i18n';

beforeEach(() => useI18nStore.getState().setLanguage('zh-CN'));
afterEach(() => useI18nStore.getState().setLanguage('system'));

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function task(id: string, dueAt: string | null, scheduling: Partial<Task> = {}): Task {
  return {
    id, userId: 'user', title: id, status: 'todo', dueAt, priority: 0, createdAt: '2026-01-01',
    sortOrder: 0, tagIds: [], reminderOffsets: [], ...scheduling,
  } as Task;
}

describe('Today task groups', () => {
  let container: HTMLElement;
  let root: Root;
  let original: Task;
  let observedTasks: Task[];

  async function render(tasks: Task[]) {
    function Harness() {
      const [items, setItems] = useState(tasks);
      observedTasks = items;
      return <TasksView
        tasks={items.map((item) => toTaskView(item, [], [], [], [], new Date()))}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={() => {}}
        onAddTask={() => {}}
        onToggleTask={(id, completed) => {
          setItems((current) => current.map((item) => item.id === id
            ? { ...item, status: completed ? 'completed' : 'todo' } : item));
        }}
        onRescheduleTask={async (ids) => {
          const moved = items.filter((item) => ids.includes(item.id));
          setItems((current) => current.map((item) => ids.includes(item.id)
            ? { ...item, ...rescheduleTaskDay(item, currentDate()) } : item));
          return {
            count: moved.length,
            undo: async () => {
              setItems((current) => current.map((item) => moved.find(({ id }) => id === item.id) ?? item));
            },
          };
        }}
      />;
    }
    await act(async () => root.render(<Harness />));
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    original = task('Overdue task', toIso(`${currentDate(-2)}T10:00`), {
      startAt: toIso(`${currentDate(-2)}T10:00`),
      endAt: toIso(`${currentDate(-2)}T11:00`),
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function button(label: string): HTMLButtonElement {
    const match = [...container.querySelectorAll('button')].find((candidate) =>
      candidate.getAttribute('aria-label') === label || candidate.textContent?.trim().startsWith(label));
    expect(match).toBeDefined();
    return match!;
  }

  async function click(target: HTMLButtonElement) {
    await act(async () => target.click());
  }

  it('separates overdue and today tasks and restores the original times within five seconds', async () => {
    await render([original, task('Today task', toIso(currentDate())), task('Future task', toIso(currentDate(1)))]);
    const section = button('已过期').closest('section');
    expect(section?.textContent).toContain('Overdue task');
    expect(section?.textContent).not.toContain('Today task');
    expect(container.textContent).toContain('Today task');
    expect(container.textContent).not.toContain('Future task');

    const toggle = button('已过期');
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)?.hasAttribute('inert')).toBe(true);

    await click(button('顺延'));
    expect(observedTasks[0]?.dueAt).toBe(toIso(`${currentDate()}T10:00`));
    expect(container.querySelector('[role="status"]')?.textContent).toContain('已顺延 1 项');
    await act(async () => vi.advanceTimersByTimeAsync(4900));
    await click(button('已顺延 1 项，撤销'));
    expect(observedTasks[0]).toMatchObject({
      dueAt: original.dueAt, startAt: original.startAt, endAt: original.endAt,
    });
  });

  it('expires rollover undo after five seconds', async () => {
    await render([original]);
    await click(button('顺延'));
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    const undo = container.querySelector<HTMLButtonElement>('[role="status"] button');
    if (undo) await click(undo);
    expect(observedTasks[0]?.dueAt).toBe(toIso(`${currentDate()}T10:00`));
  });

  it('moves an all-day task to today in the task timezone', async () => {
    const dueAt = `${currentDate(-2)}T00:00:00+14:00`;
    await render([task('Overseas task', dueAt, { isAllDay: true, timezone: 'Pacific/Kiritimati' })]);
    await click(button('顺延'));
    expect(taskDay(observedTasks[0]!)).toBe(currentDate());
    await click(button('已顺延 1 项，撤销'));
    expect(observedTasks[0]?.dueAt).toBe(dueAt);
  });

  it('allows completion to be undone for three seconds', async () => {
    await render([task('Today task', toIso(currentDate()))]);
    await click(button('完成 Today task'));
    expect(observedTasks[0]?.status).toBe('completed');
    await act(async () => vi.advanceTimersByTimeAsync(2900));
    await click(button('已完成 1 项，撤销'));
    expect(observedTasks[0]?.status).toBe('todo');

    await click(button('完成 Today task'));
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    const undo = container.querySelector<HTMLButtonElement>('[role="status"] button');
    if (undo) await click(undo);
    expect(observedTasks[0]?.status).toBe('completed');
  });

  it('keeps abandoned tasks out of overdue and lets them be restored', async () => {
    await render([
      task('Dropped overdue', toIso(`${currentDate(-2)}T10:00`), { status: 'abandoned' }),
      task('Dropped today', toIso(currentDate()), { status: 'abandoned' }),
      task('Open today', toIso(currentDate())),
    ]);
    expect(container.textContent).not.toContain('已过期');
    expect(container.textContent).not.toContain('Dropped overdue');
    expect(button('已放弃').textContent).toContain('已放弃 (1)');
    expect(container.textContent).toContain('Dropped today');

    await click(button('恢复任务 Dropped today'));
    expect(observedTasks.find(({ id }) => id === 'Dropped today')?.status).toBe('todo');
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
});

describe('quick-add reminder defaults', () => {
  let container: HTMLElement;
  let root: Root;
  let captured: { task: unknown; schedule?: DateTimeRangeValue }[];

  async function render(activeList: 'today' | 'inbox') {
    captured = [];
    function Harness() {
      return <TasksView
        tasks={[]}
        activeList={activeList}
        selectedTaskId={null}
        onSelectTask={() => {}}
        onAddTask={(task, schedule) => { captured.push({ task, schedule }); }}
        onToggleTask={() => {}}
        onRescheduleTask={async () => ({ count: 0, undo: async () => {} })}
      />;
    }
    await act(async () => root.render(<Harness />));
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function submitQuickAdd(title: string) {
    const input = container.querySelector('input[placeholder*="添加任务"]') as HTMLInputElement;
    expect(input).toBeDefined();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, title);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submit = [...container.querySelectorAll<HTMLButtonElement>('button[type="submit"]')].find((button) => button.textContent?.includes('添加'));
    expect(submit).toBeDefined();
    await act(async () => { submit!.click(); });
  }

  it('seeds on-time and five-minute reminders when the quick-add list already has a date anchor', async () => {
    await render('today');
    await submitQuickAdd('买牛奶');
    expect(captured).toHaveLength(1);
    expect(captured[0]?.schedule?.reminderOffsets).toEqual([0, 5]);
  });

  it('submits an explicit empty reminder array when there is no date anchor', async () => {
    await render('inbox');
    await submitQuickAdd('随手记');
    expect(captured).toHaveLength(1);
    expect(captured[0]?.schedule?.reminderOffsets).toEqual([]);
  });
});
