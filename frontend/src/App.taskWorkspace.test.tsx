import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { currentDate } from './features/tasks/taskData';
import { useI18nStore } from './i18n';
import type { Task } from './types/domain';

const fixtures = vi.hoisted(() => ({ tasks: [] as Task[] }));

vi.mock('./runtime', () => ({
  apiClient: {
    getUserId: () => 'layout-user',
    resolveUrl: (path: string) => new URL(path, 'https://dailyos.test'),
    getWorkspaceKey: () => 'layout-user',
    subscribeSession: () => () => undefined,
  },
  db: {
    outbox: { toArray: async () => [] },
    taskAttachmentUploads: { where: () => ({ equals: () => ({ sortBy: async () => [] }) }) },
  },
  refreshProfile: async () => undefined,
  startNativeWorkspace: () => () => undefined,
  syncEngine: { subscribeEvents: () => () => undefined },
  syncPendingPreferences: async () => undefined,
  useEntities: (type: string) => type === 'task' ? fixtures.tasks.slice() : [],
  usePreferences: () => ({}),
  useUserId: () => 'layout-user',
}));

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

const firstTitle = 'Prepare the agenda';
const secondTitle = 'Review the notes';
const emptyTitle = '选择一条任务查看或编辑详情';
const detailName = '任务详情';
const sidebarName = '任务清单导航';

function renderWorkspace(route: string, width: number) {
  useI18nStore.getState().setLanguage('zh-CN');
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: media === '(width < 768px)' && width < 768
      || media === '(width >= 1280px)' && width >= 1280,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  window.history.replaceState(null, '', `#/${route}`);
  fixtures.tasks = [firstTitle, secondTitle].map((title, index) => ({
    id: `task-${index}`, userId: 'layout-user', version: 1,
    createdAt: '2026-01-01', updatedAt: '2026-01-01', deletedAt: null,
    title, projectId: null, content: null, priority: index === 0 ? 3 : 0,
    status: 'todo', isAllDay: true, startAt: null, endAt: null, dueAt: currentDate(),
    completedAt: null, timezone: null, rrule: null, tagIds: [], reminderOffsets: [], sortOrder: index,
  }));
  render(<App />);
}

function taskList() {
  const list = screen.getByRole('main').querySelector<HTMLElement>('.task-workspace-list');
  expect(list).not.toBeNull();
  return list!;
}

const panelQuery = () => screen.queryByRole('complementary', { name: detailName });
const drawerQuery = () => screen.queryByRole('dialog', { name: detailName });

afterEach(() => {
  cleanup();
  useI18nStore.getState().setLanguage('system');
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', window.location.pathname);
});

describe.each(['tasks', 'filters'])('#/%s responsive layout', (route) => {
  it.each([1280, 1920])('keeps the docked panel and list mounted at %ipx', (width) => {
    renderWorkspace(route, width);

    const list = taskList();
    const sidebar = screen.getByLabelText(sidebarName);
    const panel = screen.getByRole('complementary', { name: detailName });
    expect(within(panel).getByText(emptyTitle)).toBeTruthy();

    fireEvent.click(within(list).getByText(firstTitle));
    expect(panelQuery()).toBe(panel);
    expect(within(panel).getByDisplayValue(firstTitle)).toBeTruthy();
    expect(within(panel).queryByText(emptyTitle)).toBeNull();

    fireEvent.click(within(list).getByText(secondTitle));
    expect(panelQuery()).toBe(panel);
    expect(within(panel).getByDisplayValue(secondTitle)).toBeTruthy();
    expect(within(panel).queryByDisplayValue(firstTitle)).toBeNull();

    fireEvent.click(within(panel).getByTitle('关闭详情'));
    expect(panelQuery()).toBe(panel);
    expect(within(panel).getByText(emptyTitle)).toBeTruthy();
    expect(taskList()).toBe(list);
    expect(screen.getByLabelText(sidebarName)).toBe(sidebar);
    expect(drawerQuery()).toBeNull();
  });

  it.each([768, 1080, 1279])('opens and dismisses a right overlay at %ipx', async (width) => {
    renderWorkspace(route, width);

    const list = taskList();
    const sidebar = screen.getByLabelText(sidebarName);
    expect(panelQuery()).toBeNull();
    expect(drawerQuery()).toBeNull();

    fireEvent.click(within(list).getByText(firstTitle));
    const drawer = screen.getByRole('dialog', { name: detailName });
    expect(drawer.classList.contains('task-detail-overlay')).toBe(true);
    expect(within(drawer).getByDisplayValue(firstTitle)).toBeTruthy();
    expect(panelQuery()).toBeNull();
    expect(taskList()).toBe(list);
    expect(screen.getByLabelText(sidebarName)).toBe(sidebar);
    expect(within(screen.getByRole('main')).queryByRole('dialog')).toBeNull();

    fireEvent.keyDown(drawer, { key: 'Escape' });
    await waitFor(() => expect(drawerQuery()).toBeNull());

    fireEvent.click(within(list).getByText(secondTitle));
    const reopened = screen.getByRole('dialog', { name: detailName });
    expect(within(reopened).getByDisplayValue(secondTitle)).toBeTruthy();
    const backdrop = reopened.previousElementSibling;
    expect(backdrop?.getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(backdrop!);
    await waitFor(() => expect(drawerQuery()).toBeNull());
    expect(taskList()).toBe(list);
  });

  it('keeps the bottom navigation and draggable task sheet on mobile', async () => {
    renderWorkspace(route, 767);

    const list = taskList();
    const navigation = screen.getByRole('navigation', { name: '移动端底部导航' });
    expect(screen.queryByLabelText(sidebarName)).toBeNull();
    expect(panelQuery()).toBeNull();

    fireEvent.click(within(list).getByText(firstTitle));
    const drawer = screen.getByRole('dialog', { name: detailName });
    expect(drawer.classList.contains('task-detail-overlay')).toBe(false);
    expect(within(drawer).getByDisplayValue(firstTitle)).toBeTruthy();
    const handle = within(drawer).getByRole('button', { name: '展开详情' });
    fireEvent.click(handle);
    expect(within(drawer).getByRole('button', { name: '收起详情' })).toBe(handle);

    fireEvent.click(within(drawer).getByTitle('关闭详情'));
    await waitFor(() => expect(drawerQuery()).toBeNull());
    expect(taskList()).toBe(list);
    expect(screen.getByRole('navigation', { name: '移动端底部导航' })).toBe(navigation);
  });
});

it('filters tasks using the toolbar in the middle column', () => {
  renderWorkspace('filters', 1280);

  const list = taskList();
  const toolbar = within(list).getByRole('region', { name: '任务筛选' });
  const toggle = within(toolbar).getByRole('button', { expanded: false });
  fireEvent.click(toggle);
  fireEvent.click(within(toolbar).getByRole('button', { name: '高' }));
  expect(within(list).getByText(firstTitle)).toBeTruthy();
  expect(within(list).queryByText(secondTitle)).toBeNull();
});
