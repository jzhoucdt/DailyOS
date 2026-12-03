import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Task } from '../types';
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

  async function render(task: Task | null, docked = true) {
    const presentation = docked ? 'docked' : 'mobile';
    await act(async () => root.render(
      <TaskWorkspaceLayout viewport={presentation} selectedTaskId={task?.id ?? null} detail={
        <TaskDetailDrawer task={task} presentation={presentation} onClose={onClose}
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
