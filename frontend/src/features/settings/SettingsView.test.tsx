import { useI18nStore } from '../../i18n';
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
  revokeSession: vi.fn(),
  appearance: { theme: 'system', applyAppearancePreferences: () => undefined },
}));

vi.mock('../../runtime', () => ({
  apiClient: { request: mocks.request, revokeSession: mocks.revokeSession, getSessionId: () => undefined, resolveUrl: (path: string) => new URL(path, 'http://localhost') },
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
      expect(entryIds()).toHaveLength(7);
      expect(entry('local')).toBeNull();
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
    it('requires confirmation before revoking the current profile session', async () => {
      await mount();
      await click(button('退出登录'));
      expect(mocks.revokeSession).not.toHaveBeenCalled();
      await click(button('取消'));
      expect(button('确认退出')).toBeUndefined();
      await click(button('退出登录'));
      await click(button('确认退出'));
      expect(mocks.revokeSession).toHaveBeenCalledExactlyOnceWith();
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
