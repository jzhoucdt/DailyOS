import { useI18nStore } from '../../i18n';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ request: vi.fn(), config: {} as Record<string, unknown> }));

vi.mock('../../runtime', () => ({
  apiClient: {
    request: mocks.request,
    getConfiguredBaseUrl: () => 'http://localhost',
    isNative: () => false,
    setBaseUrl: () => undefined,
    setTokens: () => undefined,
  },
}));

import { AuthView } from './AuthView';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const CODE = 'DAILY-TEST-1234';

const authConfig = (mode: 'closed' | 'invite' | 'open', announcements: unknown[] = []) => ({
  auth_mode: 'password', allow_signup: mode !== 'closed', signup_mode: mode, announcements,
  provider: 'none', enabled: false, prefix: '', scene_id: '', region: '', site_key: '', version: '0.1.14',
});

describe('AuthView signup modes', () => {
  let container: HTMLElement;
  let root: Root;

  const button = (label: string) => [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
  const inviteInput = () => container.querySelector<HTMLInputElement>('input[name=invite_code]');
  const click = (element: Element | null | undefined) => act(async () => { element?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const mount = async (mode: 'closed' | 'invite' | 'open', announcements: unknown[] = []) => {
    mocks.config = authConfig(mode, announcements);
    await act(async () => root.render(<AuthView />));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  };
  const submit = () => act(async () => {
    container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    useI18nStore.getState().setLanguage('zh-CN');
    window.history.replaceState({}, '', '/');
    mocks.request.mockReset();
    mocks.request.mockImplementation(async (url: string) => (url.endsWith('/config') ? mocks.config : {}));
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState({}, '', '/');
  });

  it('closed: hides the signup entry and any invite field', async () => {
    window.history.replaceState({}, '', `/?invite=${CODE}`);
    await mount('closed');
    expect(button('注册新账号')).toBeUndefined();
    expect(inviteInput()).toBeNull();
    expect(container.textContent).toContain('登录');
  });

  it('invite: shows the signup entry and requires an invite code', async () => {
    await mount('invite');
    expect(inviteInput()).toBeNull();
    await click(button('注册新账号'));
    expect(inviteInput()).not.toBeNull();
    expect(inviteInput()?.required).toBe(true);
    expect(inviteInput()?.value).toBe('');
  });

  it('invite: prefills from ?invite= and switches to register mode', async () => {
    window.history.replaceState({}, '', `/?invite=%20${CODE}%20`);
    await mount('invite');
    expect(inviteInput()?.value).toBe(CODE);
    expect(button('返回登录')).toBeDefined();
    await submit();
    expect(mocks.request).toHaveBeenCalledWith('/api/v1/auth/signup', expect.objectContaining({
      method: 'POST', json: expect.objectContaining({ invite_code: CODE }),
    }));
  });

  it('invite: refuses to submit without a code', async () => {
    await mount('invite');
    await click(button('注册新账号'));
    await submit();
    expect(mocks.request.mock.calls.some(([url]) => String(url).endsWith('/signup'))).toBe(false);
    expect(container.querySelector('[role=alert]')?.textContent).toContain('邀请码');
  });

  it('open: signs up without an invite code', async () => {
    window.history.replaceState({}, '', `/?invite=${CODE}`);
    await mount('open');
    expect(button('注册新账号')).toBeDefined();
    await click(button('注册新账号'));
    expect(inviteInput()).toBeNull();
    await submit();
    const call = mocks.request.mock.calls.find(([url]) => String(url).endsWith('/signup'));
    expect(call).toBeDefined();
    expect((call?.[1] as { json: { invite_code?: string } }).json.invite_code).toBeUndefined();
  });

  it('shows announcements from the auth config', async () => {
    await mount('closed', [{
      id: 'n1', title: '计划维护', message: '今晚停机', level: 'maintenance', starts_at: null, ends_at: null,
      is_active: true, dismissible: false, created_by: null, created_at: '2026-12-01T00:00:00Z',
    }]);
    expect(container.textContent).toContain('计划维护');
    expect(container.querySelector(`button[aria-label='关闭']`)).toBeNull();
  });
});
