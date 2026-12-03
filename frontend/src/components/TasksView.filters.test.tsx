import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TasksView } from './TasksView';
import { useI18nStore } from '../i18n';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe('filters page layout', () => {
  let container: HTMLElement;
  let root: Root;

  async function render(activeList: 'filter' | 'today', isMobile = false) {
    await act(async () => root.render(
      <TasksView tasks={[]} activeList={activeList} selectedTaskId={null} onSelectTask={() => {}} onAddTask={() => {}} onToggleTask={() => {}} isMobile={isMobile} />,
    ));
  }

  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    useI18nStore.getState().setLanguage('system');
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  });

  it('shares the task list width and ultrawide cap when switching from tasks to filters', async () => {
    await render('today');
    const listClasses = container.firstElementChild?.className;
    expect(listClasses).toContain('task-list-content');
    expect(listClasses).toContain('w-full');
    await render('filter');
    expect(container.firstElementChild?.className).toBe(listClasses);
  });

  it.each([false, true])('keeps the collapsible filter bar for isMobile=%s', async (isMobile) => {
    await render('filter', isMobile);
    expect(container.querySelector('aside[aria-label="筛选条件"]')).toBeNull();
    expect(container.querySelector('section[aria-label="任务筛选"] button[aria-expanded="false"]')).not.toBeNull();
  });
});
