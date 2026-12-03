import { useI18nStore } from '../../../i18n';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock('../../../runtime', () => ({
  apiClient: { request: mocks.request },
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

import type { LoadStatus, Pat, SecurityData } from '../security/useSecurityData';
import { TokensSection } from './TokensSection';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const pat = (id: string, revoked: string | null = null): Pat => ({
  id, key_prefix: `k${id}`, name: `令牌-${id}`, scopes: ['read', 'write'],
  created_at: '2026-12-01T00:00:00Z', expires_at: null, revoked_at: revoked,
});

const notify = vi.fn();
const retryTokens = vi.fn();

function Harness({ initial, status = 'ready' }: { initial: Pat[]; status?: LoadStatus }) {
  const [tokens, setTokens] = useState(initial);
  const data: SecurityData = {
    sessions: [], tokens, sessionsStatus: 'ready', tokensStatus: status,
    setSessions: () => undefined, setTokens, revokeOtherSessions: async () => 0, retrySessions: () => undefined, retryTokens,
  };
  return <TokensSection data={data} notify={notify} />;
}

describe('TokensSection', () => {
  let container: HTMLElement;
  let root: Root;
  const writeText = vi.fn();

  const buttons = (text: string) => Array.from(container.querySelectorAll('button')).filter((entry) => entry.textContent?.trim() === text);
  const click = (element: Element | null | undefined) => act(async () => { element?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const mount = (initial: Pat[], status?: LoadStatus) => act(async () => root.render(<Harness initial={initial} status={status} />));
  const revokeButton = (id: string) => container.querySelector(`[aria-label="吊销令牌 令牌-${id}"]`);
  const generate = () => act(async () => {
    container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    mocks.request.mockReset();
    notify.mockReset();
    retryTokens.mockReset();
    writeText.mockReset();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  describe('revoke confirmation (T6)', () => {
    it('filters revoked tokens and shows the existing empty text', async () => {
      await mount([pat('p1'), pat('p2', '2026-12-02T00:00:00Z')]);
      expect(container.textContent).toContain('令牌-p1');
      expect(container.textContent).not.toContain('令牌-p2');
      await act(async () => root.render(<Harness key='empty' initial={[]} />));
      expect(container.textContent).toContain('尚未创建访问令牌');
    });

    it('cancelling sends no request', async () => {
      await mount([pat('p1')]);
      await click(revokeButton('p1'));
      expect(container.textContent).toContain('撤销后使用此令牌的客户端将立即失效，无法恢复');
      await click(buttons('取消')[0]);
      expect(mocks.request).not.toHaveBeenCalled();
      expect(container.textContent).not.toContain('撤销后使用此令牌');
    });

    it('confirming sends DELETE /pats/{id} and removes the row', async () => {
      mocks.request.mockResolvedValueOnce(undefined);
      await mount([pat('p1'), pat('p2')]);
      await click(revokeButton('p1'));
      await click(buttons('确认撤销')[0]);
      expect(mocks.request).toHaveBeenCalledWith('/api/v1/auth/pats/p1', { method: 'DELETE' });
      expect(container.textContent).not.toContain('令牌-p1');
      expect(container.textContent).toContain('令牌-p2');
    });

    it('a failed revoke restores the row and shows an inline error', async () => {
      mocks.request.mockRejectedValueOnce(new Error('boom'));
      await mount([pat('p1')]);
      await click(revokeButton('p1'));
      await click(buttons('确认撤销')[0]);
      expect(container.textContent).toContain('令牌-p1');
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('吊销令牌失败：boom');
    });

    it('offers a page-local retry when the list failed to load', async () => {
      await mount([], 'error');
      await click(buttons('重试')[0]);
      expect(retryTokens).toHaveBeenCalledTimes(1);
    });
  });

  describe('generation (T7)', () => {
    const created = { ...pat('p9'), token: 'dos_pat_kp9_SECRETVALUE' };

    it('posts a fixed read/write scope and shows the plaintext once', async () => {
      mocks.request.mockResolvedValueOnce(created);
      await mount([]);
      expect(container.textContent).toContain('权限：读取、写入');
      await generate();
      expect(mocks.request).toHaveBeenCalledWith('/api/v1/auth/pats', { method: 'POST', json: { name: 'DailyOS MCP', scopes: ['read', 'write'] } });
      expect(container.textContent).toContain('dos_pat_kp9_SECRETVALUE');
      expect(container.textContent).toContain('令牌只显示这一次');
      expect(container.textContent).toContain('令牌-p9');
    });

    it('reports a successful copy', async () => {
      mocks.request.mockResolvedValueOnce(created);
      writeText.mockResolvedValueOnce(undefined);
      await mount([]);
      await generate();
      await click(buttons('复制令牌')[0]);
      expect(writeText).toHaveBeenCalledWith('dos_pat_kp9_SECRETVALUE');
      expect(buttons('已复制')).toHaveLength(1);
    });

    it('reports a failed copy', async () => {
      mocks.request.mockResolvedValueOnce(created);
      writeText.mockRejectedValueOnce(new Error('denied'));
      await mount([]);
      await generate();
      await click(buttons('复制令牌')[0]);
      expect(container.textContent).toContain('复制失败，请手动选中复制');
    });

    it('collapses the plaintext on "我已保存"', async () => {
      mocks.request.mockResolvedValueOnce(created);
      await mount([]);
      await generate();
      await click(buttons('我已保存')[0]);
      expect(container.textContent).not.toContain('SECRETVALUE');
    });

    it('clears the plaintext when the page is left and re-entered', async () => {
      mocks.request.mockResolvedValueOnce(created);
      await mount([]);
      await generate();
      expect(container.textContent).toContain('SECRETVALUE');
      await act(async () => root.render(<div />));
      expect(container.textContent).not.toContain('SECRETVALUE');
      await mount([created]);
      expect(container.textContent).not.toContain('SECRETVALUE');
    });

    it('a failed generation shows no plaintext', async () => {
      mocks.request.mockRejectedValueOnce(new Error('nope'));
      await mount([]);
      await generate();
      expect(container.textContent).not.toContain('令牌只显示这一次');
      expect(notify).toHaveBeenCalledWith('生成访问令牌失败：nope');
    });
  });
});
