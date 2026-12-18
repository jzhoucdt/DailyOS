import { useI18nStore } from '../../i18n';
import { ApiClient, ApiError } from '../../lib/apiClient';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  android: false,
  desktop: false,
  permission: 'default',
  sessions: [] as unknown[],
  pats: [] as unknown[],
  failPats: false,
  me: undefined as unknown,
  request: vi.fn(),
  requestBlob: vi.fn(),
  refreshSnapshot: vi.fn(),
  revokeSession: vi.fn(),
  appearance: { theme: 'system', applyAppearancePreferences: () => undefined },
}));

vi.mock('../../sessionLifecycle', () => ({
  completeLogout: vi.fn(),
  flushPendingOutbox: vi.fn(),
  getPendingOutboxCount: async () => 0,
}));
vi.mock('../../runtime', () => ({
  syncEngine: { refreshSnapshot: mocks.refreshSnapshot },
  apiClient: { request: mocks.request, requestBlob: mocks.requestBlob, revokeSession: mocks.revokeSession, getSessionId: () => undefined, resolveUrl: (path: string) => new URL(path, 'http://localhost') },
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  refreshProfile: async () => undefined,
  saveProfile: async () => undefined,
  updatePreferences: async () => '',
  useEntities: () => [],
  usePreferences: () => ({ weekViewOpacity: 0.85, weekColorMode: 'tag', defaultPomodoroMin: 25 }),
  useUserId: () => 'u1',
}));
vi.mock('../../native/androidBridge', () => ({
  isAndroidCapacitor: () => mocks.android,
  requestAndroidNotificationPermission: async () => true,
  getAndroidKeepAliveStatus: async () => ({ notificationGranted: true, batteryIgnored: false, exactAlarmGranted: true }),
  requestAndroidBatteryOptimization: async () => undefined,
  requestAndroidExactAlarmPermission: async () => undefined,
  openAndroidAutoStartSettings: async () => undefined,
}));
vi.mock('../../native/tauriBridge', () => ({
  isTauri: () => mocks.desktop,
  getDesktopWidget: async () => undefined,
  getLaunchAtLogin: async () => undefined,
  setLaunchAtLogin: async () => undefined,
  setWidgetOpacity: async () => undefined,
  toggleDesktopWidget: async () => undefined,
}));
vi.mock('../../native/webNotifications', () => ({
  webTaskReminderPermission: () => mocks.permission,
  requestWebTaskReminderPermission: async () => 'granted',
}));
vi.mock('../../lib/haptics', () => ({ setHapticsEnabled: () => undefined, useHapticsEnabled: () => true }));
vi.mock('../../lib/appUpdater', () => ({
  APP_VERSION: '0.1.6',
  checkLatestRelease: async () => null,
  compareSemver: () => 0,
  detectUpdatePlatform: () => 'windows',
  downloadAndInstallUpdate: async () => ({ ok: true }),
}));
vi.mock('../../theme/appearanceStore', () => ({
  useAppearanceStore: (selector: (state: unknown) => unknown) => selector(mocks.appearance),
}));
vi.mock('../../theme/ThemeProvider', () => ({ useResolvedTheme: () => 'light' }));

import { getVisibleSections } from './nav/settingsNav';
import { SettingsView } from './SettingsView';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const envCases = {
  web: { android: false, desktop: false, permission: 'default' },
  webNoNotify: { android: false, desktop: false, permission: 'unsupported' },
  desktop: { android: false, desktop: true, permission: 'unsupported' },
  android: { android: true, desktop: false, permission: 'default' },
} as const;

function setEnv(name: keyof typeof envCases) {
  Object.assign(mocks, envCases[name]);
  const { android, desktop, permission } = envCases[name];
  return { isDesktop: desktop, isAndroid: android, notifySupported: android || permission !== 'unsupported' };
}

function setWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
}

describe('SettingsView', () => {
  let container: HTMLElement;
  let root: Root;

  const entry = (id: string) => container.querySelector<HTMLButtonElement>(`[data-section="${id}"]`);
  const entryIds = () => Array.from(container.querySelectorAll('[data-section]')).map((node) => node.getAttribute('data-section'));
  const button = (label: string) => [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
  const click = (element: Element | null | undefined) => act(async () => { element?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const press = (element: Element | null, key: string) => act(async () => { element?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
  const mount = async () => {
    await act(async () => root.render(<SettingsView avatarUrl='/a.png' avatarCustom={false} onChangeAvatar={async () => undefined} />));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  };

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    Object.assign(mocks, { android: false, desktop: false, permission: 'default', sessions: [], pats: [], failPats: false, me: undefined });
    mocks.request.mockReset();
    mocks.refreshSnapshot.mockReset().mockResolvedValue(undefined);
    mocks.requestBlob.mockReset();
    mocks.revokeSession.mockReset();
    mocks.request.mockImplementation(async (url: string) => {
      if (url.endsWith('/sessions')) return mocks.sessions;
      if (url.endsWith('/pats')) {
        if (mocks.failPats) throw new Error('down');
        return mocks.pats;
      }
      if (url.endsWith('/auth/me')) return mocks.me;
      return undefined;
    });
    setWidth(1024);
    window.localStorage.clear();
    useI18nStore.getState().setLanguage('zh-CN');
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    setWidth(1024);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('changes the Appearance language and refreshes its summary', async () => {
    setWidth(500);
    await mount();
    await click(entry('appearance'));
    expect(button('简体中文')?.getAttribute('aria-pressed')).toBe('true');
    await click(button('English'));
    expect(button('English')?.getAttribute('aria-pressed')).toBe('true');
    expect(button('Simplified Chinese')).toBeDefined();
    expect(button('Follow System')).toBeDefined();
    await click(container.querySelector('[aria-label="Back to settings"]'));
    expect(entry('appearance')?.textContent).toContain('English');
    expect(container.querySelector('h1')?.textContent).toBe('Settings');
  });

  describe('entries match getVisibleSections (T1, T9)', () => {
    it.each(Object.keys(envCases) as (keyof typeof envCases)[])('wide menu and narrow list on %s', async (name) => {
      const expected = getVisibleSections(setEnv(name)).map((section) => section.id);
      await mount();
      expect(entryIds()).toEqual(expected);
      await act(async () => root.unmount());
      root = createRoot(container);
      setWidth(500);
      await mount();
      expect(entryIds()).toEqual(expected);
    });

    it('hides reminders and local when web notifications are unsupported', async () => {
      setEnv('webNoNotify');
      await mount();
      expect(entry('reminders')).toBeNull();
      expect(entry('local')).toBeNull();
    });

    it('shows reminders and local on desktop and reminders on Android', async () => {
      setEnv('desktop');
      await mount();
      expect(entry('reminders')).not.toBeNull();
      expect(entry('local')).not.toBeNull();
      await act(async () => root.unmount());
      root = createRoot(container);
      setEnv('android');
      await mount();
      expect(entryIds()).toHaveLength(9);
      expect(entry('local')).toBeNull();
    });
  });

  describe('TickTick CSV import', () => {
    async function openPicker() {
      await mount();
      await click(entry('dataManagement'));
      return container.querySelector<HTMLInputElement>('input[type="file"]')!;
    }

    async function selectFile(picker: HTMLInputElement, file?: File) {
      await act(async () => {
        Object.defineProperty(picker, 'files', { configurable: true, value: file ? [file] : [] });
        picker.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }

    it('opens the picker, uploads with bearer auth and refreshes tasks after success', async () => {
      useI18nStore.getState().setLanguage('en-US');
      const picker = await openPicker();
      expect(container.querySelector('h2')?.textContent).toBe('Data Management');
      expect(picker.accept).toBe('.csv,text/csv');
      const showPicker = vi.spyOn(picker, 'click').mockImplementation(() => undefined);
      await click(button('Import TickTick (Dida365) CSV'));
      expect(showPicker).toHaveBeenCalledOnce();

      let finish!: (response: Response) => void;
      const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValue(new Promise((resolve) => { finish = resolve; }));
      const baseUrl = 'https://example.test/daily';
      const client = new ApiClient({ baseUrl, fetch, tokens: { accessToken: 'test-access', refreshToken: 'test-refresh' } });
      mocks.request.mockImplementationOnce(client.request.bind(client));
      const file = new File(['Title\nExample'], 'backup.CSV', { type: 'text/csv' });
      await selectFile(picker, file);
      expect(button('Importing…')?.disabled).toBe(true);
      expect(picker.disabled).toBe(true);
      expect(mocks.refreshSnapshot).not.toHaveBeenCalled();
      const [url, init] = fetch.mock.calls[0]!;
      expect(String(url)).toBe(`${baseUrl}/api/v1/import/ticktick-csv`);
      expect(init?.method).toBe('POST');
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-access');
      expect(new Headers(init?.headers).has('Content-Type')).toBe(false);
      expect(init?.body).toBeInstanceOf(FormData);
      expect((init?.body as FormData).get('file')).toBe(file);

      await act(async () => finish(Response.json({ imported: 3, skipped: 1 })));
      expect(mocks.refreshSnapshot).toHaveBeenCalledOnce();
      expect(container.textContent).toContain('3 imported, 1 skipped.');
      expect(button('Import TickTick (Dida365) CSV')?.disabled).toBe(false);
      expect(picker.disabled).toBe(false);
    });

    it('shows upload errors, permits retry and keeps counts if only the refresh fails', async () => {
      setWidth(500);
      const picker = await openPicker();
      expect(container.querySelector('h2')?.textContent).toBe('数据管理');
      const file = new File(['Title\nExample'], 'tasks.csv');
      mocks.request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ imported: 1, skipped: 0 });
      await selectFile(picker, file);
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('导入失败：offline');
      expect(mocks.refreshSnapshot).not.toHaveBeenCalled();
      expect(button('导入滴答清单（TickTick）CSV')?.disabled).toBe(false);

      mocks.refreshSnapshot.mockRejectedValueOnce(new Error('offline'));
      await selectFile(picker, file);
      expect(container.textContent).toContain('已导入 1 项，跳过 0 项。');
      expect(container.textContent).not.toContain('导入失败');
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('下次同步');
    });

    it('ignores cancellation, rejects non-CSV files and localizes server limits', async () => {
      const picker = await openPicker();
      mocks.request.mockClear();
      await selectFile(picker);
      expect(container.querySelector('[role="alert"]')).toBeNull();
      await selectFile(picker, new File(['Example'], 'tasks.txt'));
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('CSV');
      expect(mocks.request).not.toHaveBeenCalled();
      mocks.request.mockRejectedValueOnce(new ApiError(413, { detail: 'CSV row limit exceeded' }));
      await selectFile(picker, new File(['Title\nExample'], 'tasks.csv'));
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('10,000 行');
      expect(mocks.refreshSnapshot).not.toHaveBeenCalled();
    });
  });

  describe('calendar sync', () => {
    beforeEach(() => {
      useI18nStore.getState().setLanguage('en-US');
    });

    it.each([
      ['en-US', 'CalDAV Two-Way Sync', 'CalDAV server URL', 'Copy server URL', 'Copied', 'Personal Access Token (PAT)'],
      ['zh-CN', 'CalDAV 双向同步', 'CalDAV 服务器地址', '复制服务器地址', '已复制', '个人访问令牌（PAT）'],
    ] as const)('shows and copies the CalDAV server URL in %s', async (language, title, label, copy, copied, credentials) => {
      useI18nStore.getState().setLanguage(language);
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
      await mount();
      await click(entry('calendarSync'));

      const card = container.querySelector('section[aria-labelledby="calendar-caldav-heading"]');
      const address = card?.querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
      const url = `${window.location.origin}/caldav/`;
      expect(card?.querySelector('h3')?.textContent).toBe(title);
      expect(card?.textContent).toContain(credentials);
      expect(address?.readOnly).toBe(true);
      expect(address?.value).toBe(url);
      await click(button(copy));
      expect(writeText).toHaveBeenCalledExactlyOnceWith(url);
      expect(card?.querySelector('button')?.textContent?.trim()).toBe(copied);
    });

    it('imports the selected calendar and shows all counts and warnings', async () => {
      const file = new File(['BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'], 'calendar.ics', { type: 'text/calendar' });
      mocks.request.mockImplementation(async (path: string) => {
        if (path.endsWith('/feed-token')) return { active: false, created_at: null };
        if (path.endsWith('/import-ics')) return { created: 2, updated: 1, skipped: 1, warnings: ['Missing UID'] };
        return [];
      });
      await mount();
      await click(entry('calendarSync'));
      expect(container.querySelector('h2')?.textContent).toBe('Calendar Sync');
      expect(button('Import .ics')?.disabled).toBe(true);
      const fileInput = container.querySelector<HTMLInputElement>('[aria-label="iCalendar file"]')!;
      await act(async () => {
        Object.defineProperty(fileInput, 'files', { value: [file] });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(button('Import .ics')?.disabled).toBe(false);
      await act(async () => {
        fileInput.form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      const request = mocks.request.mock.calls.find(([path]) => path === '/api/v1/calendar/import-ics');
      expect(request?.[1].method).toBe('POST');
      expect(request?.[1].body.get('file')).toBe(file);
      expect(container.textContent).toContain('2 created, 1 updated, 1 skipped');
      expect(container.textContent).toContain('Missing UID');
    });

    it('downloads the authenticated calendar export as dailyos.ics', async () => {
      const blob = new Blob(['BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'], { type: 'text/calendar' });
      const createObjectURL = vi.fn(() => 'blob:calendar');
      const revokeObjectURL = vi.fn();
      vi.stubGlobal('URL', class extends URL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      });
      const downloads: { filename: string; href: string }[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        downloads.push({ filename: this.download, href: this.href });
      });
      mocks.requestBlob.mockResolvedValue(blob);
      await mount();
      await click(entry('calendarSync'));
      vi.useFakeTimers();
      await click(button('Download .ics'));
      expect(mocks.requestBlob).toHaveBeenCalledExactlyOnceWith('/api/v1/calendar/export.ics');
      expect(createObjectURL).toHaveBeenCalledExactlyOnceWith(blob);
      expect(downloads).toEqual([{ filename: 'dailyos.ics', href: 'blob:calendar' }]);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:calendar');
    });

    it('generates, copies, resets, and revokes the subscription link', async () => {
      const feedPath = '/api/v1/calendar/feed-token';
      const createdAt = '2026-12-07T00:00:00Z';
      let generation = 0;
      mocks.request.mockImplementation(async (path: string, options?: { method?: string }) => {
        if (path !== feedPath) return [];
        if (options?.method === 'POST') {
          return { feed_path: `/api/v1/calendar/feed/token-${++generation}.ics`, created_at: createdAt };
        }
        if (options?.method === 'DELETE') return undefined;
        return { active: false, created_at: null };
      });
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
      await mount();
      await click(entry('calendarSync'));
      expect(container.textContent).toContain('Subscription is inactive');
      await click(button('Generate link'));
      const link = () => container.querySelector<HTMLInputElement>('[aria-label="Subscription link"]');
      const firstUrl = `${window.location.origin}/api/v1/calendar/feed/token-1.ics`;
      expect(link()?.value).toBe(firstUrl);
      expect(container.textContent).toContain('Subscription active since');
      await click(button('Copy link'));
      expect(writeText).toHaveBeenCalledExactlyOnceWith(firstUrl);
      expect(button('Copied')).toBeDefined();
      await click(button('Reset link'));
      expect(link()?.value).toBe(`${window.location.origin}/api/v1/calendar/feed/token-2.ics`);
      expect(button('Copy link')).toBeDefined();
      await click(button('Revoke link'));
      expect(mocks.request).toHaveBeenLastCalledWith(feedPath, { method: 'DELETE' });
      expect(link()).toBeNull();
      expect(container.textContent).toContain('Subscription is inactive');
    });
  });

  describe('admin entry', () => {
    const user = (isAdmin: boolean) => ({ id: 'u1', phone: null, nickname: null, username: 'tester', email: null, is_admin: isAdmin, is_active: true });

    it('hides the Admin entry for a regular user', async () => {
      mocks.me = user(false);
      await mount();
      expect(entry('admin')).toBeNull();
      await act(async () => root.unmount());
      root = createRoot(container);
      setWidth(500);
      await mount();
      expect(entry('admin')).toBeNull();
    });

    it('hides the Admin entry while the current user is unknown', async () => {
      mocks.me = undefined;
      await mount();
      expect(entry('admin')).toBeNull();
    });

    it('shows the Admin entry only for an administrator and opens the panel', async () => {
      mocks.me = user(true);
      await mount();
      expect(entry('admin')).not.toBeNull();
      await click(entry('admin'));
      expect(container.querySelector('h2')?.textContent).toBe('管理后台');
      expect(container.textContent).toContain('邀请码管理');
      expect(container.textContent).toContain('用户与权限');
      expect(container.textContent).toContain('系统公告 / 维护通知');
    });
  });

  describe('summaries (T2)', () => {
    beforeEach(() => setWidth(500));

    it('shows device and token counts without counting revoked tokens', async () => {
      mocks.sessions = [{ id: 's1' }, { id: 's2' }, { id: 's3' }];
      mocks.pats = [{ id: 'p1', revoked_at: null }, { id: 'p2', revoked_at: '2026-12-01' }];
      await mount();
      expect(entry('sessions')?.textContent).toContain('3 台设备');
      expect(entry('tokens')?.textContent).toContain('1 个令牌');
    });

    it('shows a weak failure hint only for the failed request', async () => {
      mocks.failPats = true;
      mocks.sessions = [{ id: 's1' }];
      await mount();
      expect(entry('tokens')?.textContent).toContain('读取失败');
      expect(entry('sessions')?.textContent).toContain('1 台设备');
    });

    it('shows device counts while the token request is pending', async () => {
      let resolveTokens!: (tokens: unknown[]) => void;
      const tokens = new Promise<unknown[]>((resolve) => { resolveTokens = resolve; });
      mocks.request.mockImplementation((url: string) => url.endsWith('/pats') ? tokens : Promise.resolve([{ id: 's1' }]));
      await mount();
      expect(entry('sessions')?.textContent).toContain('1 台设备');
      expect(entry('tokens')?.textContent).not.toContain('1 个令牌');
      await act(async () => resolveTokens([{ id: 't1', revoked_at: null }]));
      expect(entry('tokens')?.textContent).toContain('1 个令牌');
    });

    it('shows keep-alive progress on Android', async () => {
      setEnv('android');
      await mount();
      expect(entry('reminders')?.textContent).toContain('已授权 2/3');
    });
  });

  describe('detail open and back (T3)', () => {
    it('offers an explicit local-data choice before signing out', async () => {
      const { completeLogout } = await import('../../sessionLifecycle');
      await mount();
      await click(button('退出登录'));
      expect(completeLogout).not.toHaveBeenCalled();
      expect(button('退出并保留本地数据')).toBeTruthy();
      await click(button('退出并保留本地数据'));
      expect(completeLogout).toHaveBeenCalledExactlyOnceWith({ clearCache: false });
    });

    it('narrow: opens a second level and returns to the list', async () => {
      setWidth(500);
      await mount();
      await click(entry('tokens'));
      expect(container.querySelector('h2')?.textContent).toBe('MCP 访问令牌');
      expect(entryIds()).toEqual([]);
      await click(container.querySelector('[aria-label="返回设置列表"]'));
      expect(container.querySelector('h2')).toBeNull();
      expect(entry('tokens')).not.toBeNull();
    });

    it('wide: defaults to the first entry and switches the right pane from the menu', async () => {
      await mount();
      expect(entry('profile')?.getAttribute('aria-current')).toBe('page');
      expect(container.querySelector('h2')?.textContent).toBe('个人资料');
      expect(container.querySelector('[aria-label="返回设置列表"]')).toBeNull();
      await click(entry('about'));
      expect(container.querySelector('h2')?.textContent).toBe('关于 DailyOS');
      expect(entry('about')?.getAttribute('aria-current')).toBe('page');
      expect(entry('profile')?.getAttribute('aria-current')).toBeNull();
    });

    it('keeps the selection when the viewport widens', async () => {
      setWidth(500);
      await mount();
      await click(entry('tokens'));
      await act(async () => { setWidth(1024); window.dispatchEvent(new Event('resize')); });
      expect(entry('tokens')?.getAttribute('aria-current')).toBe('page');
      expect(container.querySelector('h2')?.textContent).toBe('MCP 访问令牌');
    });
  });

  describe('menu keyboard (T4)', () => {
    it('moves with arrows/Home/End, marks aria-current and uses a roving tabindex', async () => {
      await mount();
      expect(entry('profile')?.tabIndex).toBe(0);
      expect(entry('sessions')?.tabIndex).toBe(-1);
      await press(entry('profile'), 'ArrowDown');
      expect(entry('sessions')?.getAttribute('aria-current')).toBe('page');
      expect(entry('sessions')?.tabIndex).toBe(0);
      expect(entry('profile')?.tabIndex).toBe(-1);
      await press(entry('sessions'), 'End');
      expect(entry('about')?.getAttribute('aria-current')).toBe('page');
      await press(entry('about'), 'Home');
      expect(entry('profile')?.getAttribute('aria-current')).toBe('page');
      await press(entry('profile'), 'ArrowUp');
      expect(entry('profile')?.getAttribute('aria-current')).toBe('page');
    });
  });
});
