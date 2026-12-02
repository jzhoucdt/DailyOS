import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ revokeSession: vi.fn(), sessionId: undefined as string | undefined }));

vi.mock('../../../runtime', () => ({
  apiClient: { revokeSession: mocks.revokeSession, getSessionId: () => mocks.sessionId },
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

import type { LoadStatus, SecurityData, ServerSession } from '../security/useSecurityData';
import { SessionsSection } from './SessionsSection';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const session = (id: string, platform = 'android'): ServerSession => ({
  id, device_name: `设备-${id}`, platform, created_at: '2026-12-01T00:00:00Z',
  last_active_at: '2026-12-01T01:00:00Z', last_ip: null, expires_at: '2027-01-01T00:00:00Z',
});

const notify = vi.fn();
const retrySessions = vi.fn();

function Harness({ initial, status = 'ready' }: { initial: ServerSession[]; status?: LoadStatus }) {
  const [sessions, setSessions] = useState(initial);
  const data: SecurityData = {
    sessions, tokens: [], sessionsStatus: status, tokensStatus: 'ready',
    setSessions, setTokens: () => undefined, retrySessions, retryTokens: () => undefined,
  };
  return <SessionsSection data={data} notify={notify} />;
}

describe('SessionsSection (T5)', () => {
  let container: HTMLElement;
  let root: Root;

  const buttons = (text: string) => Array.from(container.querySelectorAll('button')).filter((entry) => entry.textContent?.trim() === text);
  const click = (element: Element | undefined) => act(async () => { element?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const mount = (initial: ServerSession[], status?: LoadStatus) => act(async () => root.render(<Harness initial={initial} status={status} />));
  const confirmMessages = () => container.textContent?.split('移除此设备？该设备将需要重新登录').length ?? 1;

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    mocks.revokeSession.mockReset();
    mocks.sessionId = undefined;
    notify.mockReset();
    retrySessions.mockReset();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('cancelling the inline confirmation sends no request', async () => {
    await mount([session('s1')]);
    expect(container.textContent).not.toContain('移除此设备？');
    await click(buttons('移除')[0]);
    expect(container.textContent).toContain('移除此设备？该设备将需要重新登录');
    await click(buttons('取消')[0]);
    expect(mocks.revokeSession).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('移除此设备？');
    expect(container.textContent).toContain('设备-s1');
  });

  it('confirming revokes the selected session and removes the row', async () => {
    mocks.revokeSession.mockResolvedValueOnce(undefined);
    await mount([session('s1'), session('s2')]);
    await click(buttons('移除')[0]);
    await click(buttons('确认移除')[0]);
    expect(mocks.revokeSession).toHaveBeenCalledExactlyOnceWith('s1');
    expect(container.textContent).not.toContain('设备-s1');
    expect(container.textContent).toContain('设备-s2');
  });

  it('a failed removal restores the row and shows an inline error', async () => {
    mocks.revokeSession.mockRejectedValueOnce(new Error('boom'));
    await mount([session('s1')]);
    await click(buttons('移除')[0]);
    await click(buttons('确认移除')[0]);
    expect(container.textContent).toContain('设备-s1');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('移除会话失败：boom');
    expect(buttons('确认移除')[0]?.disabled).toBe(false);
  });

  it('only one row is in the confirming state at a time', async () => {
    await mount([session('s1'), session('s2')]);
    await click(buttons('移除')[0]);
    await click(buttons('移除')[0]);
    expect(confirmMessages()).toBe(2);
  });

  it('shows no current-device badge when the token sid matches no row', async () => {
    await mount([session('s1')]);
    expect(container.textContent).not.toContain('当前设备');
    mocks.sessionId = 'other';
    await act(async () => root.render(<Harness initial={[session('s1')]} />));
    expect(container.textContent).not.toContain('当前设备');
  });

  it('badges only the row whose id equals the token sid and warns before removing it', async () => {
    mocks.sessionId = 's2';
    await mount([session('s1'), session('s2')]);
    expect(container.textContent?.split('当前设备').length).toBe(2);
    await click(buttons('移除')[1]);
    expect(container.textContent).toContain('这是当前设备，移除后将退出当前登录');
    expect(mocks.revokeSession).not.toHaveBeenCalled();
  });

  it('shows the skeleton while loading, the existing empty text, and a retry on failure', async () => {
    await mount([], 'loading');
    expect(container.querySelectorAll('[aria-busy="true"] > div')).toHaveLength(2);
    await act(async () => root.render(<Harness initial={[]} />));
    expect(container.textContent).toContain('暂时没有可显示的设备会话');
    await act(async () => root.render(<Harness initial={[]} status='error' />));
    expect(container.textContent).toContain('部分登录安全信息暂时无法读取。');
    await click(buttons('重试')[0]);
    expect(retrySessions).toHaveBeenCalledTimes(1);
  });
});
