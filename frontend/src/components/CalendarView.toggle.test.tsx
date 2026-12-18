import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types/domain';
import { currentDate, toIso } from '../features/tasks/taskData';

const mocks = vi.hoisted(() => ({
  tasks: [] as unknown[],
  empty: [] as unknown[],
  preferences: { weekColorMode: 'project', weekViewColor: null, weekViewOpacity: 0.85 } as Record<string, unknown>,
}));

vi.mock('../runtime', () => ({
  useEntities: (type: string) => (type === 'task' ? mocks.tasks : mocks.empty),
  usePreferences: () => mocks.preferences,
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  updatePreferences: vi.fn(async () => ''),
  upsertEntity: vi.fn(async () => ''),
}));

import { CalendarView } from './CalendarView';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function task(id: string, status: Task['status']): Task {
  return {
    id, userId: 'user', title: id, status, priority: 0, createdAt: '2026-01-01', sortOrder: 0, tagIds: [], reminderOffsets: [],
    dueAt: toIso(`${currentDate()}T10:00`), startAt: toIso(`${currentDate()}T10:00`), endAt: toIso(`${currentDate()}T11:00`),
  } as unknown as Task;
}

describe('CalendarView timeline cards', () => {
  let container: HTMLElement;
  let root: Root;
  const onOpenTask = vi.fn();
  const onToggleTask = vi.fn(async () => {});

  async function mount(status: Task['status'], { withToggle = true, isMobile = false } = {}) {
    mocks.tasks = [task('t1', status)];
    await act(async () => root.render(
      <CalendarView isDark={false} isMobile={isMobile} onCreateTask={() => {}} onOpenTask={onOpenTask}
        onToggleTask={withToggle ? onToggleTask : undefined} />,
    ));
  }
  const card = () => container.querySelector<HTMLElement>('[data-task-id="t1"]')!;
  const toggle = () => card().querySelector<HTMLButtonElement>('[data-complete-toggle]');

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    onOpenTask.mockClear();
    onToggleTask.mockClear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  describe.each([
    { layout: 'desktop', isMobile: false, touchClass: 'touch-none' },
    { layout: 'mobile', isMobile: true, touchClass: 'touch-pan-y' },
  ])('$layout', ({ isMobile, touchClass }) => {
    it('opens the task once on a native click without pointer events', async () => {
      await mount('todo', { isMobile });
      await act(async () => { card().click(); });
      expect(onOpenTask).toHaveBeenCalledExactlyOnceWith('t1');
      expect(onToggleTask).not.toHaveBeenCalled();
    });

    it('applies the layout touch class to the card', async () => {
      await mount('todo', { isMobile });
      expect(card().classList.contains(touchClass)).toBe(true);
    });

    it('completes a todo card without opening the task', async () => {
      await mount('todo', { isMobile });
      const button = toggle();
      expect(button).not.toBeNull();
      expect(button!.getAttribute('aria-pressed')).toBe('false');
      await act(async () => { button!.click(); });
      expect(onToggleTask).toHaveBeenCalledExactlyOnceWith('t1', true);
      expect(onOpenTask).not.toHaveBeenCalled();
    });

    it('ignores clicks inside the resize handle', async () => {
      await mount('todo', { isMobile });
      const grip = card().querySelector<HTMLElement>('[data-resize="end"] span');
      await act(async () => { grip!.click(); });
      expect(onOpenTask).not.toHaveBeenCalled();
      expect(onToggleTask).not.toHaveBeenCalled();
    });
  });

  it('reopens a completed card', async () => {
    await mount('completed');
    const button = toggle();
    expect(button!.getAttribute('aria-pressed')).toBe('true');
    await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onToggleTask).toHaveBeenCalledWith('t1', false);
    expect(onOpenTask).not.toHaveBeenCalled();
  });

  it('keeps Enter on the button from opening the drawer', async () => {
    await mount('todo');
    await act(async () => { toggle()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    expect(onOpenTask).not.toHaveBeenCalled();
  });

  it('renders no toggle button when onToggleTask is absent', async () => {
    await mount('todo', { withToggle: false });
    expect(toggle()).toBeNull();
  });
});
