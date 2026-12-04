import { useI18nStore } from '../../i18n';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ request: vi.fn(), setTokens: vi.fn(), config: {} as Record<string, unknown> }));

vi.mock('../../runtime', () => ({
  apiClient: {
    request: mocks.request,
    getConfiguredBaseUrl: () => 'http://localhost',
    isNative: () => false,
    setBaseUrl: () => undefined,
    setTokens: mocks.setTokens,
  },
}));

import { ApiError } from '../../lib/apiClient';
import { AuthView } from './AuthView';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const authConfig = (needsSetup: boolean, signupMode: 'closed' | 'invite' | 'open' = 'open') => ({
  auth_mode: 'password', allow_signup: signupMode !== 'closed', signup_mode: signupMode, needs_setup: needsSetup,
  announcements: [], provider: 'none', enabled: false, prefix: '', scene_id: '', region: '', site_key: '', version: '0.1.15',
});

const session = {
  access_token: 'access', refresh_token: 'refresh', user: { id: 'admin-1' },
};

describe('AuthView first-run setup', () => {
  let container: HTMLElement;
  let root: Root;

  const button = (label: string) => [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
  const field = (name: string) => container.querySelector<HTMLInputElement>(`input[name=${name}]`);
  const type = (name: string, value: string) => act(async () => {
    const element = field(name)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const submit = () => act(async () => {
    container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  const mount = async (needsSetup: boolean) => {
    mocks.config = authConfig(needsSetup);
    await act(async () => root.render(<AuthView />));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  };
  const fillSetup = async (confirm = 'correct-horse') => {
    await type('username', 'owner');
    await type('password', 'correct-horse');
    await type('confirm_password', confirm);
  };
  const setupCalls = () => mocks.request.mock.calls.filter(([url]) => String(url).endsWith('/auth/setup'));

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    useI18nStore.getState().setLanguage('zh-CN');
    mocks.request.mockReset();
    mocks.setTokens.mockReset();
    mocks.request.mockImplementation(async (url: string) => (url.endsWith('/config') ? mocks.config : {}));
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('needs_setup: true renders the setup wizard without signup tabs', async () => {
    await mount(true);
    expect(container.textContent).toContain('欢迎使用 DailyOS · 创建首个管理员账号');
    expect(field('confirm_password')).not.toBeNull();
    expect(button('注册新账号')).toBeUndefined();
    expect(field('invite_code')).toBeNull();
  });

  it('renders the English wizard copy', async () => {
    useI18nStore.getState().setLanguage('en-US');
    await mount(true);
    expect(container.textContent).toContain('Welcome to DailyOS · Create Admin Account');
  });

  it('submits to /auth/setup and signs in directly', async () => {
    mocks.request.mockImplementation(async (url: string) => (url.endsWith('/config') ? mocks.config : session));
    await mount(true);
    await fillSetup();
    await submit();
    expect(setupCalls()).toHaveLength(1);
    expect(setupCalls()[0]![1]).toMatchObject({ method: 'POST', auth: false, json: expect.objectContaining({ username: 'owner', password: 'correct-horse' }) });
    expect(mocks.request.mock.calls.some(([url]) => String(url).endsWith('/login'))).toBe(false);
    expect(mocks.setTokens).toHaveBeenCalledWith({ accessToken: 'access', refreshToken: 'refresh', userId: 'admin-1' });
  });

  it('rejects mismatched passwords before calling the server', async () => {
    await mount(true);
    await fillSetup('different-pass');
    await submit();
    expect(setupCalls()).toHaveLength(0);
    expect(container.querySelector('[role=alert]')?.textContent).toContain('不一致');
  });

  it('needs_setup: false renders the normal login and signup entry', async () => {
    await mount(false);
    expect(container.textContent).not.toContain('创建首个管理员账号');
    expect(field('confirm_password')).toBeNull();
    expect(button('注册新账号')).toBeDefined();
    expect(container.textContent).toContain('用户名或邮箱');
  });

  it('403 during setup refetches the config and falls back to login', async () => {
    mocks.request.mockImplementation(async (url: string) => {
      if (url.endsWith('/config')) return mocks.config;
      throw new ApiError(403, { detail: 'Setup has already been completed' });
    });
    await mount(true);
    await fillSetup();
    mocks.config = authConfig(false);
    await submit();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(mocks.request.mock.calls.filter(([url]) => String(url).endsWith('/config')).length).toBeGreaterThanOrEqual(2);
    expect(container.textContent).not.toContain('创建首个管理员账号');
    expect(container.textContent).toContain('用户名或邮箱');
    expect(container.textContent).toContain('初始化已完成');
    expect(mocks.setTokens).not.toHaveBeenCalled();
  });
});
