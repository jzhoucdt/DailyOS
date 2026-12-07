import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';

const mocks = vi.hoisted(() => ({ request: vi.fn(), setTokens: vi.fn(), enabled: false }));

vi.mock('../../runtime', () => ({
  apiClient: {
    request: mocks.request,
    resolveUrl: (path: string) => new URL(path, window.location.origin),
    getConfiguredBaseUrl: () => window.location.origin,
    isNative: () => false,
    setBaseUrl: vi.fn(),
    setTokens: mocks.setTokens,
  },
}));

import { AuthView } from './AuthView';
import { useOidcCallback } from './useOidcCallback';

function AuthViewWithCallback() {
  const { error, pending } = useOidcCallback();
  return <AuthView oidcError={error} oidcPending={pending} />;
}

describe('AuthView single sign-on', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    useI18nStore.getState().setLanguage('zh-CN');
    window.history.replaceState(null, '', '/');
    mocks.request.mockReset();
    mocks.setTokens.mockReset();
    mocks.enabled = false;
    mocks.request.mockImplementation(async (path: string) => {
      if (path.endsWith('/config')) return { auth_mode: 'password', allow_signup: true, signup_mode: 'invite', provider: 'none' };
      if (path.endsWith('/providers')) return { oidc: { enabled: mocks.enabled, display_name: 'Team Login' } };
      if (path.endsWith('/exchange')) return { access_token: 'a', refresh_token: 'r', user: { id: 'sso-user' } };
    });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, '', '/');
  });

  it('discovers providers and adds no sign-in control when OIDC is disabled', async () => {
    await act(async () => root.render(<AuthView />));
    expect(mocks.request).toHaveBeenCalledWith('/api/v1/auth/providers', expect.objectContaining({ auth: false }));
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).not.toContain('Team Login');
  });

  it('shows the configured provider and forwards the invite entered in the signup form', async () => {
    mocks.enabled = true;
    await act(async () => root.render(<AuthView />));
    const link = container.querySelector('a');
    expect(link?.textContent).toBe('使用 Team Login 登录');
    expect(link?.getAttribute('href')).toBe(`${window.location.origin}/api/v1/auth/oidc/login`);

    const register = [...container.querySelectorAll('button')].find((button) => button.textContent === '注册新账号');
    await act(async () => register?.click());
    const invite = container.querySelector<HTMLInputElement>('input[name=invite_code]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(invite, ' TEAM+INVITE ');
      invite.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(link?.getAttribute('href')).toBe(`${window.location.origin}/api/v1/auth/oidc/login?invite=TEAM%2BINVITE`);
  });

  it('exchanges the callback code once under Strict Mode using device metadata', async () => {
    window.history.replaceState({ keep: true }, '', '/?oidc_code=code&view=day#today');
    await act(async () => root.render(<StrictMode><AuthViewWithCallback /></StrictMode>));
    const exchanges = mocks.request.mock.calls.filter(([path]) => path === '/api/v1/auth/oidc/exchange');
    expect(exchanges).toHaveLength(1);
    expect(exchanges[0]?.[1]).toMatchObject({ method: 'POST', auth: false, credentials: 'same-origin', json: {
      code: 'code', platform: 'web', device_name: expect.stringMatching(/^DailyOS Web/), client_id: localStorage.getItem('dailyos.client_id'),
    } });
    expect(mocks.setTokens).toHaveBeenCalledOnce();
    expect(mocks.setTokens).toHaveBeenCalledWith({ accessToken: 'a', refreshToken: 'r', userId: 'sso-user' });
    expect(window.location.search).toBe('?view=day');
    expect(window.location.hash).toBe('#today');
    expect(window.history.state).toEqual({ keep: true });
  });

  it('localizes callback errors and removes them from the URL', async () => {
    window.history.replaceState(null, '', '/?oidc_error=invite_required');
    await act(async () => root.render(<AuthViewWithCallback />));
    expect(container.querySelector('[role=alert]')?.textContent).toBe('使用单点登录创建账号时需要邀请码。');
    expect(window.location.search).toBe('');
    await act(async () => useI18nStore.getState().setLanguage('en-US'));
    expect(container.querySelector('[role=alert]')?.textContent).toBe('You need an invite code to create an account with single sign-on.');
    expect(mocks.setTokens).not.toHaveBeenCalled();
  });
});
