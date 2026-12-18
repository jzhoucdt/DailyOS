import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  userId: 'account-a' as string | undefined,
  setTokens: vi.fn(), revokeSession: vi.fn(async () => undefined),
  stop: vi.fn(), start: vi.fn(), syncNow: vi.fn(),
  dbClose: vi.fn(), dbDelete: vi.fn(async () => undefined), dbOpen: vi.fn(async () => undefined),
  outboxEntries: [] as { entityType: string; entityId: string; status: string }[],
  entityRows: new Map<string, { userId?: string }>(),
  appearanceReset: vi.fn(), customReset: vi.fn(), languageReset: vi.fn(),
}));

vi.mock('./lib/apiClient', () => ({
  apiClient: {
    getUserId: () => mocks.userId,
    getSessionId: () => 'session-a',
    getAccessToken: () => mocks.userId ? 'token' : undefined,
    setTokens: mocks.setTokens.mockImplementation((tokens) => { mocks.userId = tokens?.userId; }),
    revokeSession: mocks.revokeSession,
    subscribeRevocation: () => () => undefined,
  },
}));
vi.mock('./storage/db', () => ({
  db: {
    close: mocks.dbClose,
    delete: mocks.dbDelete,
    open: mocks.dbOpen,
    outbox: {
      where: () => ({ equals: () => ({ toArray: async () => mocks.outboxEntries }) }),
    },
    entityTable: () => ({ get: async (id: string) => mocks.entityRows.get(id) }),
  },
}));
vi.mock('./storage/syncEngine', () => ({
  syncEngine: { stop: mocks.stop, start: mocks.start, syncNow: mocks.syncNow },
}));
vi.mock('./theme/appearanceStore', () => ({ useAppearanceStore: { getState: () => ({ applyAppearancePreferences: mocks.appearanceReset }) } }));
vi.mock('./theme/customThemeStore', () => ({
  emptyCustomTheme: () => ({ version: 1, light: {}, dark: {} }),
  useCustomThemeStore: { setState: mocks.customReset },
}));
vi.mock('./i18n', () => ({ useI18nStore: { getState: () => ({ selectScope: mocks.languageReset }) } }));

describe('session lifecycle', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.userId = 'account-a';
    mocks.setTokens.mockClear();
    mocks.revokeSession.mockClear();
    mocks.dbClose.mockClear();
    mocks.dbDelete.mockClear();
    mocks.dbOpen.mockClear();
    mocks.outboxEntries = [];
    mocks.entityRows.clear();
    localStorage.clear();
    sessionStorage.clear();
    vi.stubGlobal('indexedDB', {});
    vi.stubGlobal('caches', { keys: async () => [], delete: vi.fn(async () => true) });
  });

  it('counts pending outbox mutations for the active user only', async () => {
    mocks.outboxEntries = [
      { entityType: 'task', entityId: 'a1', status: 'pending' },
      { entityType: 'task', entityId: 'b1', status: 'pending' },
    ];
    mocks.entityRows.set('a1', { userId: 'account-a' });
    mocks.entityRows.set('b1', { userId: 'account-b' });
    const lifecycle = await import('./sessionLifecycle');
    await expect(lifecycle.getPendingOutboxCount()).resolves.toBe(1);
  });

  it('does not report an offline pending outbox as flushed', async () => {
    mocks.outboxEntries = [{ entityType: 'task', entityId: 'a1', status: 'pending' }];
    mocks.entityRows.set('a1', { userId: 'account-a' });
    vi.stubGlobal('navigator', Object.create(navigator, { onLine: { value: false } }));
    const lifecycle = await import('./sessionLifecycle');
    await expect(lifecycle.flushPendingOutbox()).rejects.toThrow('offline');
  });

  it('retains database cache on logout while immediately clearing the local session', async () => {
    const lifecycle = await import('./sessionLifecycle');
    await lifecycle.completeLogout({ clearCache: false });
    expect(mocks.setTokens).toHaveBeenCalledWith(null);
    expect(mocks.revokeSession).toHaveBeenCalledWith('session-a');
    expect(mocks.dbDelete).not.toHaveBeenCalled();
    expect(localStorage.getItem(lifecycle.cacheOwnerKey)).toBe('account-a');
  });

  it('clears IndexedDB, Cache Storage, scoped storage, and stores on explicit cache wipe', async () => {
    const cacheDelete = vi.fn(async () => true);
    vi.stubGlobal('caches', { keys: async () => ['dailyos-cache'], delete: cacheDelete });
    localStorage.setItem('dailyos-pending-preferences:account-a', '{}');
    localStorage.setItem('dailyos-nav-prefs', '{}');
    const lifecycle = await import('./sessionLifecycle');
    await lifecycle.completeLogout({ clearCache: true });
    expect(mocks.dbDelete).toHaveBeenCalledOnce();
    expect(cacheDelete).toHaveBeenCalledWith('dailyos-cache');
    expect(localStorage.getItem('dailyos-pending-preferences:account-a')).toBeNull();
    expect(localStorage.getItem('dailyos-nav-prefs')).toBeNull();
    expect(localStorage.getItem(lifecycle.cacheOwnerKey)).toBeNull();
    expect(mocks.appearanceReset).toHaveBeenCalledWith({ theme: 'system', sleepModeEnabled: false });
    expect(mocks.customReset).toHaveBeenCalled();
    expect(mocks.languageReset).toHaveBeenCalledWith(null);
  });

  it('wipes storage on forced revocation and publishes the lock notice', async () => {
    const lifecycle = await import('./sessionLifecycle');
    localStorage.setItem('dailyos-pending-preferences:account-a', '{}');
    await lifecycle.forceSessionRevocation();
    expect(mocks.dbDelete).toHaveBeenCalledOnce();
    expect(localStorage.getItem(lifecycle.cacheOwnerKey)).toBeNull();
    expect(localStorage.getItem('dailyos-pending-preferences:account-a')).toBeNull();
    expect(lifecycle.hasRevocationNotice()).toBe(true);
  });

  it('wipes the previous owner cache before accepting another account', async () => {
    const lifecycle = await import('./sessionLifecycle');
    localStorage.setItem(lifecycle.cacheOwnerKey, 'account-a');
    mocks.userId = 'account-b';
    await lifecycle.ensureCacheOwner('account-b');
    expect(mocks.dbDelete).toHaveBeenCalledOnce();
    expect(localStorage.getItem(lifecycle.cacheOwnerKey)).toBe('account-b');
    expect(mocks.start).toHaveBeenCalled();
  });

  it('keeps a retained cache when the same user signs back in', async () => {
    const lifecycle = await import('./sessionLifecycle');
    localStorage.setItem(lifecycle.cacheOwnerKey, 'account-a');
    await lifecycle.ensureCacheOwner('account-a');
    expect(mocks.dbDelete).not.toHaveBeenCalled();
    expect(mocks.start).toHaveBeenCalled();
  });

  it('locks and wipes when a sibling tab broadcasts revocation', async () => {
    const channels: { emit: (data: unknown) => void }[] = [];
    class FakeBroadcastChannel {
      private handler?: (event: MessageEvent) => void;
      constructor() { channels.push({ emit: (data) => this.handler?.({ data } as MessageEvent) }); }
      addEventListener(_type: string, handler: (event: MessageEvent) => void) { this.handler = handler; }
      postMessage() {}
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    const lifecycle = await import('./sessionLifecycle');
    channels[0]?.emit({ type: 'revoked' });
    await vi.waitFor(() => expect(mocks.dbDelete).toHaveBeenCalled());
    expect(lifecycle.hasRevocationNotice()).toBe(true);
  });

  it('uses the storage event fallback to lock and wipe a sibling tab', async () => {
    const lifecycle = await import('./sessionLifecycle');
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'dailyos-session-revocation-event',
      newValue: JSON.stringify({ type: 'revoked', nonce: Date.now() }),
    }));
    await vi.waitFor(() => expect(mocks.dbDelete).toHaveBeenCalled());
    expect(lifecycle.hasRevocationNotice()).toBe(true);
  });
});
