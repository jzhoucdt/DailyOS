import { useI18nStore } from '../../../i18n';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock('../../../runtime', () => ({
  apiClient: { request: mocks.request },
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

import type { AuthUser } from '../admin/useCurrentUser';
import { AdminSection } from './AdminSection';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const invite = (id: string, status = 'active'): Record<string, unknown> => ({
  id, code: `DAILY-${id}-0001`, note: null, max_uses: 3, used_count: 1, expires_at: null,
  revoked_at: status === 'revoked' ? '2026-12-02T00:00:00Z' : null, created_by: null, created_by_username: null,
  created_at: '2026-12-01T00:00:00Z', status,
});
const person = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id, username: `user-${id}`, email: null, is_admin: false, is_active: true, created_at: '2026-12-01T00:00:00Z',
  invited_by_code_id: null, invited_by_code: null, ...extra,
});
const notice = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id, title: `公告-${id}`, message: `内容-${id}`, level: 'info', starts_at: null, ends_at: null, is_active: true,
  dismissible: true, created_by: null, created_at: '2026-12-01T00:00:00Z', ...extra,
});

const me: AuthUser = { id: 'me', phone: null, nickname: null, username: 'user-me', email: null, is_admin: true, is_active: true };
const lists: Record<string, unknown[]> = {};

describe('AdminSection', () => {
  let container: HTMLElement;
  let root: Root;
  const notify = vi.fn();
  const writeText = vi.fn();

  const buttons = (text: string) => [...container.querySelectorAll('button')].filter((entry) => entry.textContent?.trim() === text);
  const click = (element: Element | null | undefined) => act(async () => { element?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const mount = async () => { await act(async () => root.render(<AdminSection notify={notify} currentUser={me} />)); await settle(); };
  const calls = (method: string) => mocks.request.mock.calls.filter(([, options]) => (options?.method ?? 'GET') === method);
  const typeInto = (element: Element | null, value: string) => act(async () => {
    const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(element, value);
    element?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const submit = (form: Element | undefined) => act(async () => { form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    useI18nStore.getState().setLanguage('zh-CN');
    Object.assign(lists, {
      '/invites': [invite('AAAA'), invite('BBBB', 'revoked')],
      '/users': [person('me', { is_admin: true }), person('u2')],
      '/announcements': [notice('a1')],
    });
    notify.mockReset();
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mocks.request.mockReset();
    mocks.request.mockImplementation(async (url: string, options?: { method?: string; json?: Record<string, unknown> }) => {
      const path = url.replace('/api/v1/admin', '');
      const method = options?.method ?? 'GET';
      if (method === 'GET') return lists[path];
      if (path === '/invites') return invite('NEW1');
      if (path.endsWith('/revoke')) return invite('AAAA', 'revoked');
      if (path.startsWith('/users/')) return { ...(lists['/users'] as Record<string, unknown>[]).find((user) => user.id === path.slice(7)), ...options?.json };
      if (path === '/announcements') return notice('new', options?.json);
      if (path.startsWith('/announcements/') && method === 'PATCH') return { ...notice('a1'), ...options?.json };
      return undefined;
    });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  describe('invite codes', () => {
    it('creates a code with the defaults and lists it first', async () => {
      await mount();
      await submit(container.querySelectorAll('form')[0]);
      expect(calls('POST')[0]).toEqual(['/api/v1/admin/invites', { method: 'POST', json: { note: null, max_uses: 1, expires_at: null } }]);
      expect(container.querySelector('li')?.textContent).toContain('DAILY-NEW1-0001');
    });

    it('shows status badges and used / max', async () => {
      await mount();
      expect(container.textContent).toContain('可用');
      expect(container.textContent).toContain('已撤销');
      expect(container.textContent).toContain('已用 1 / 3');
    });

    it('copies the code and the invite link', async () => {
      await mount();
      await click(buttons('复制邀请码')[0]);
      expect(writeText).toHaveBeenLastCalledWith('DAILY-AAAA-0001');
      expect(buttons('已复制')).toHaveLength(1);
      await click(buttons('复制邀请链接')[0]);
      expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}/?invite=DAILY-AAAA-0001`);
    });

    it('revokes after confirmation and disables revoke when already revoked', async () => {
      await mount();
      expect(container.querySelector<HTMLButtonElement>(`[aria-label='撤销邀请码 DAILY-BBBB-0001']`)?.disabled).toBe(true);
      await click(container.querySelector(`[aria-label='撤销邀请码 DAILY-AAAA-0001']`));
      expect(calls('POST')).toHaveLength(0);
      await click(buttons('确认撤销')[0]);
      expect(calls('POST')[0]?.[0]).toBe('/api/v1/admin/invites/AAAA/revoke');
      expect(container.querySelector<HTMLButtonElement>(`[aria-label='撤销邀请码 DAILY-AAAA-0001']`)?.disabled).toBe(true);
    });
  });

  describe('users and permissions', () => {
    const row = (id: string) => container.querySelector(`[data-user='${id}']`);
    const rowButton = (id: string, text: string) => [...(row(id)?.querySelectorAll('button') ?? [])].find((entry) => entry.textContent?.trim() === text);

    it('blocks disabling yourself and demoting the last active admin', async () => {
      await mount();
      expect(rowButton('me', '停用账号')?.disabled).toBe(true);
      expect(rowButton('me', '停用账号')?.title).toBe('不能停用你自己的账号。');
      expect(rowButton('me', '取消管理员')?.disabled).toBe(true);
      expect(rowButton('u2', '停用账号')?.disabled).toBe(false);
      expect(rowButton('u2', '设为管理员')?.disabled).toBe(false);
    });

    it('unlocks demotion once a second active admin exists', async () => {
      lists['/users'] = [person('me', { is_admin: true }), person('u2', { is_admin: true })];
      await mount();
      expect(rowButton('me', '取消管理员')?.disabled).toBe(false);
      expect(rowButton('u2', '停用账号')?.disabled).toBe(false);
      expect(rowButton('me', '停用账号')?.disabled).toBe(true);
    });

    it('asks for confirmation before patching a user', async () => {
      await mount();
      await click(rowButton('u2', '停用账号'));
      expect(calls('PATCH')).toHaveLength(0);
      await click(buttons('确认')[0]);
      expect(calls('PATCH')[0]).toEqual(['/api/v1/admin/users/u2', { method: 'PATCH', json: { is_active: false } }]);
      expect(row('u2')?.textContent).toContain('已停用');
    });
  });

  describe('announcements', () => {
    it('creates an announcement', async () => {
      await mount();
      const form = container.querySelectorAll('form')[1];
      await typeInto(form?.querySelector('input') ?? null, '停机维护');
      await typeInto(form?.querySelector('textarea') ?? null, '今晚 22:00');
      await submit(form);
      const [, options] = calls('POST')[0]!;
      expect(options.json).toMatchObject({ title: '停机维护', message: '今晚 22:00', level: 'info', is_active: true, dismissible: true, starts_at: null, ends_at: null });
      expect(container.textContent).toContain('停机维护');
    });

    it('toggles active with a PATCH', async () => {
      await mount();
      await click(container.querySelector(`[data-announcement='a1'] input[role=switch]`));
      expect(calls('PATCH')[0]).toEqual(['/api/v1/admin/announcements/a1', { method: 'PATCH', json: { is_active: false } }]);
    });

    it('deletes after inline confirmation', async () => {
      await mount();
      await click(container.querySelector(`[aria-label='删除公告: 公告-a1']`));
      expect(calls('DELETE')).toHaveLength(0);
      await click(buttons('确认删除')[0]);
      expect(calls('DELETE')[0]).toEqual(['/api/v1/admin/announcements/a1', { method: 'DELETE' }]);
      expect(container.querySelector(`[data-announcement='a1']`)).toBeNull();
    });
  });
});
