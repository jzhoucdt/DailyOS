import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { currentDate } from './features/tasks/taskData';
import { useI18nStore, type ResolvedLocale } from './i18n';
import { setTauriEventListener } from './native/tauriBridge';
import type { Task } from './types/domain';

const fixtures = vi.hoisted(() => ({ tasks: [] as Task[] }));

vi.mock('./runtime', () => ({
  apiClient: {
    getSessionId: () => undefined,
    getUserId: () => 'layout-user',
    getWorkspaceKey: () => 'layout-workspace',
    request: async () => [],
    resolveUrl: (path: string) => new URL(path, 'https://dailyos.test'),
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

async function renderWorkspace(route: string, width: number, locale: ResolvedLocale = 'zh-CN') {
  useI18nStore.getState().setLanguage(locale);
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: media === '(width < 768px)' && width < 768
      || media === '(min-width: 768px)' && width >= 768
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
  await waitFor(() => expect(screen.queryByRole('main')).toBeTruthy());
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
  setTauriEventListener(undefined);
  useI18nStore.getState().setLanguage('system');
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', window.location.pathname);
});

describe.each(['tasks', 'filters'])('#/%s responsive layout', (route) => {
  it.each([1280, 1920])('gives the list the full width until a task is selected at %ipx', async (width) => {
    await renderWorkspace(route, width);

    const list = taskList();
    const workspace = list.parentElement!;
    const sidebar = screen.getByLabelText(sidebarName);
    const expectCollapsed = () => {
      expect(panelQuery()).toBeNull();
      expect(screen.queryByText(emptyTitle)).toBeNull();
      expect(workspace.classList.contains('task-workspace-docked')).toBe(false);
      expect(workspace.children).toHaveLength(1);
    };
    expectCollapsed();

    fireEvent.click(within(list).getByText(firstTitle));
    const panel = screen.getByRole('complementary', { name: detailName });
    expect(workspace.classList.contains('task-workspace-docked')).toBe(true);
    expect(within(panel).getByDisplayValue(firstTitle)).toBeTruthy();
    expect(within(panel).getByTitle('关闭详情')).toBeTruthy();

    fireEvent.click(within(list).getByText(secondTitle));
    expect(panelQuery()).toBe(panel);
    expect(within(panel).getByDisplayValue(secondTitle)).toBeTruthy();
    expect(within(panel).queryByDisplayValue(firstTitle)).toBeNull();

    fireEvent.click(within(panel).getByTitle('关闭详情'));
    expectCollapsed();

    fireEvent.click(within(list).getByText(firstTitle));
    expect(within(screen.getByRole('complementary', { name: detailName })).getByDisplayValue(firstTitle)).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expectCollapsed();

    expect(taskList()).toBe(list);
    expect(screen.getByLabelText(sidebarName)).toBe(sidebar);
    expect(drawerQuery()).toBeNull();
  });

  it.each([768, 1080, 1279])('opens and dismisses a right overlay at %ipx', async (width) => {
    await renderWorkspace(route, width);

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
    fireEvent.pointerDown(backdrop!);
    fireEvent.click(backdrop!);
    await waitFor(() => expect(drawerQuery()).toBeNull());
    expect(taskList()).toBe(list);
  });

  it('keeps the bottom navigation and draggable task sheet on mobile', async () => {
    await renderWorkspace(route, 767);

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

it('filters tasks using the toolbar in the middle column', async () => {
  await renderWorkspace('filters', 1280);

  const list = taskList();
  const toolbar = within(list).getByRole('region', { name: '任务筛选' });
  const toggle = within(toolbar).getByRole('button', { expanded: false });
  fireEvent.click(toggle);
  fireEvent.click(within(toolbar).getByRole('button', { name: '高' }));
  expect(within(list).getByText(firstTitle)).toBeTruthy();
  expect(within(list).queryByText(secondTitle)).toBeNull();
});

it('opens the task referenced by a desktop reminder in the main workspace', async () => {
  let onOpen: ((taskId: string) => void) | undefined;
  const unlisten = vi.fn();
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke: async () => undefined });
  setTauriEventListener(async function <T>(event: string, callback: (event: { event: string; id: number; payload: T }) => void) {
    if (event !== 'dailyos://task-reminder-open') return () => undefined;
    onOpen = (taskId) => callback({ event, id: 1, payload: { taskId } as T });
    return unlisten;
  });
  await renderWorkspace('settings', 1280);

  expect(onOpen).toBeDefined();
  act(() => onOpen?.('task-1'));

  const panel = await screen.findByRole('complementary', { name: detailName });
  expect(window.location.hash).toBe('#/tasks');
  expect(within(panel).getByDisplayValue(secondTitle)).toBeTruthy();
  cleanup();
  await waitFor(() => expect(unlisten).toHaveBeenCalledOnce());
});

it.each([
  { locale: 'en-US', navigation: 'Mobile navigation', more: 'More', stats: 'Statistics', filters: 'Filters', settings: 'Settings' },
  { locale: 'zh-CN', navigation: '移动端底部导航', more: '更多', stats: '统计报表', filters: '筛选器', settings: '设置' },
] as const)('renders localized mobile More labels in $locale', async ({ locale, navigation, more, stats, filters, settings }) => {
  await renderWorkspace('tasks', 767, locale);

  const bottomBar = screen.getByRole('navigation', { name: navigation });
  fireEvent.click(within(bottomBar).getByRole('button', { name: more }));

  const moreView = within(screen.getByRole('main'));
  expect(moreView.getByRole('button', { name: stats })).toBeTruthy();
  expect(moreView.getByRole('button', { name: filters })).toBeTruthy();
  expect(moreView.getByText(settings)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/app\.nav\./);
});

it.each(['browser', 'Android overlay handler', 'Capacitor backButton', 'in-app'] as const)(
  'returns from a mobile Settings detail to the list and More via %s back', async (method) => {
    await renderWorkspace('tasks', 767, 'en-US');

    let hardwareBack: (() => void) | undefined;
    if (method === 'Capacitor backButton') {
      vi.stubGlobal('Capacitor', {
        getPlatform: () => 'android',
        Plugins: { App: { addListener: (event: string, callback: () => void) => {
          expect(event).toBe('backButton');
          hardwareBack = callback;
          return { remove: () => { hardwareBack = undefined; } };
        } } },
      });
    }

    const bottomBar = within(screen.getByRole('navigation', { name: 'Mobile navigation' }));
    const moreButton = bottomBar.getByRole('button', { name: 'More' });
    const main = within(screen.getByRole('main'));
    fireEvent.click(moreButton);
    fireEvent.click(main.getByRole('button', { name: /^Settings/ }));
    await main.findByRole('heading', { name: 'Settings', level: 1 });
    fireEvent.click(main.getByRole('button', { name: /^Signed-in devices/ }));
    await main.findByRole('heading', { name: 'Signed-in devices', level: 2 });

    const back = (buttonName: string) => {
      switch (method) {
        case 'browser': window.history.back(); break;
        case 'Android overlay handler': expect(window.__dailyosHandleBack?.()).toBe(true); break;
        case 'Capacitor backButton': expect(hardwareBack).toBeDefined(); hardwareBack?.(); break;
        case 'in-app': fireEvent.click(main.getByRole('button', { name: buttonName })); break;
      }
    };

    back('Back to settings');
    await main.findByRole('heading', { name: 'Settings', level: 1 });
    expect(main.queryByRole('heading', { name: 'Signed-in devices', level: 2 })).toBeNull();

    back('Back');
    await main.findByRole('button', { name: /^Settings/ });
    expect(main.queryByRole('heading', { name: 'Settings', level: 1 })).toBeNull();
    expect(moreButton.getAttribute('aria-expanded')).toBe('true');
  },
);

it('returns to the previous tab when mobile Settings is opened from the drawer', async () => {
  await renderWorkspace('filters', 767, 'en-US');

  fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
  const drawer = within(screen.getByRole('dialog', { name: 'Navigation menu' }));
  fireEvent.click(drawer.getByRole('button', { name: 'Settings' }));
  await screen.findByRole('heading', { name: 'Settings', level: 1 });

  expect(window.__dailyosHandleBack?.()).toBe(true);
  await screen.findByRole('button', { name: 'Open navigation menu' });
  expect(window.location.hash).toBe('#/filters');
  expect(screen.queryByRole('dialog', { name: 'Navigation menu' })).toBeNull();
});
