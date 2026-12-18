import { apiClient } from './lib/apiClient';
import { db } from './storage/db';
import { syncEngine } from './storage/syncEngine';
import { useAppearanceStore } from './theme/appearanceStore';
import { emptyCustomTheme, useCustomThemeStore } from './theme/customThemeStore';
import { useI18nStore } from './i18n';

export const cacheOwnerKey = 'dailyos-cache-owner-user-id';
const revocationChannelName = 'dailyos-session-lifecycle';
const revocationStorageKey = 'dailyos-session-revocation-event';
export const SESSION_REVOKED_NOTICE = 'session-revoked';
type RevocationListener = () => void;
const revocationListeners = new Set<RevocationListener>();
let revocationNotice = false;
let cleanupFlight: Promise<void> | undefined;
let ownerValidationFlight: { userId: string; promise: Promise<void> } | undefined;

export function subscribeRevocationNotice(listener: RevocationListener): () => void {
  revocationListeners.add(listener);
  return () => { revocationListeners.delete(listener); };
}

export function hasRevocationNotice(): boolean { return revocationNotice; }
function clearRevocationNotice(): void {
  revocationNotice = false;
  for (const listener of revocationListeners) listener();
}

function publishRevocation(): void {
  revocationNotice = true;
  for (const listener of revocationListeners) listener();
}

function broadcastLogout(clearCache: boolean, ownerId?: string): void {
  const message = { type: 'logout', clearCache, ownerId };
  try { new BroadcastChannel(revocationChannelName).postMessage(message); } catch { /* Storage events remain available. */ }
  try {
    localStorage.setItem(revocationStorageKey, JSON.stringify({ ...message, nonce: Date.now() }));
    localStorage.removeItem(revocationStorageKey);
  } catch { /* BroadcastChannel remains available. */ }
}

function broadcastRevocation(): void {
  const message = { type: 'revoked', nonce: Date.now() };
  try { new BroadcastChannel(revocationChannelName).postMessage(message); } catch { /* Storage events remain available. */ }
  try {
    localStorage.setItem(revocationStorageKey, JSON.stringify(message));
    localStorage.removeItem(revocationStorageKey);
  } catch { /* BroadcastChannel remains available. */ }
}

async function wipeStorage(): Promise<void> {
  syncEngine.stop();
  if (typeof indexedDB !== 'undefined') {
    try {
      db.close();
      await db.delete();
      await db.open();
    } catch (error) {
      console.warn('DailyOS local database cleanup failed.', error);
      try { await db.open(); } catch { /* A later database operation can retry opening. */ }
    }
  }
  try {
    const names = await caches.keys();
    await Promise.all(names.map((name) => caches.delete(name)));
  } catch { /* Cache Storage may be unavailable in this runtime. */ }
  try {
    for (const storage of [localStorage, sessionStorage]) {
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key): key is string => key !== null);
      for (const key of keys) {
        if (key === cacheOwnerKey || key === 'dailyos-api-session' || key.startsWith('dailyos-pending-preferences:') ||
            key.startsWith('dailyos-custom-theme:account:') || key.startsWith('dailyos.language:account:') ||
            key.startsWith('dailyos:focus-live-note:') || key.startsWith('dailyos-avatar:') ||
            key.startsWith('dailyos-tag-order:') || key === 'dailyos-appearance' ||
            key === 'dailyos-custom-theme' || key === 'dailyos-custom-theme:active-scope' ||
            key === 'dailyos-theme-vars' || key === 'dailyos-nav-prefs' ||
            key === 'dailyos-stats-canvas' || key === 'dailyos:focus-habit-links' ||
            key === 'dailyos:recent-colors' || key === 'dailyos-android-reminders') storage.removeItem(key);
      }
    }
  } catch { /* Storage may be disabled. */ }
}

function resetMemoryStores(): void {
  useAppearanceStore.getState().applyAppearancePreferences({ theme: 'system', sleepModeEnabled: false });
  useCustomThemeStore.setState({ theme: emptyCustomTheme(), scope: null, updatedAt: null, editCount: 0 });
  useI18nStore.getState().selectScope(null);
}

async function clearLocalSession(clearCache: boolean, broadcast: boolean, forced = false): Promise<void> {
  const owner = apiClient.getUserId();
  apiClient.setTokens(null);
  resetMemoryStores();
  if (clearCache) {
    await wipeStorage();
    try { localStorage.removeItem(cacheOwnerKey); } catch { /* Storage may be disabled. */ }
  } else if (owner) {
    try { localStorage.setItem(cacheOwnerKey, owner); } catch { /* Retained DB data still has per-row ownership. */ }
  }
  if (broadcast) {
    if (forced) broadcastRevocation();
    else broadcastLogout(clearCache, owner);
  }
}

export async function forceSessionRevocation(options: { broadcast?: boolean } = {}): Promise<void> {
  if (cleanupFlight) return cleanupFlight;
  publishRevocation();
  cleanupFlight = clearLocalSession(true, options.broadcast !== false, true).finally(() => { cleanupFlight = undefined; });
  return cleanupFlight;
}

apiClient.subscribeRevocation(() => { void forceSessionRevocation(); });

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== revocationStorageKey || !event.newValue) return;
    let message: { type?: string; clearCache?: boolean } = {};
    try { message = JSON.parse(event.newValue); } catch { return; }
    if (message.type === 'revoked') void forceSessionRevocation({ broadcast: false });
    else if (message.type === 'logout') void clearLocalSession(message.clearCache === true, false);
  });
  try {
    const channel = new BroadcastChannel(revocationChannelName);
    channel.addEventListener('message', (event) => {
      if (event.data?.type === 'revoked') void forceSessionRevocation({ broadcast: false });
      else if (event.data?.type === 'logout') void clearLocalSession(event.data.clearCache === true, false);
    });
  } catch { /* Storage events are the cross-tab fallback. */ }
}

export async function getPendingOutboxCount(userId = apiClient.getUserId()): Promise<number> {
  if (!userId) return 0;
  const entries = await db.outbox.where('status').equals('pending').toArray();
  const owned = await Promise.all(entries.map(async (entry) => {
    const entity = await db.entityTable(entry.entityType).get(entry.entityId);
    return entity && 'userId' in entity && entity.userId === userId;
  }));
  return owned.filter(Boolean).length;
}

export async function flushPendingOutbox(): Promise<void> {
  const userId = apiClient.getUserId();
  if (!userId) return;
  if (!navigator.onLine) {
    if (await getPendingOutboxCount(userId) > 0) throw new Error('Pending changes cannot synchronize while offline.');
    return;
  }
  const started = Date.now();
  while (Date.now() - started < 30_000 && await getPendingOutboxCount(userId) > 0) {
    syncEngine.syncNow();
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (!apiClient.getAccessToken() || apiClient.getUserId() !== userId) return;
  }
  if (apiClient.getUserId() === userId && await getPendingOutboxCount(userId) > 0) {
    throw new Error('Pending changes could not be synchronized yet.');
  }
}

export async function completeLogout(options: { clearCache: boolean }): Promise<void> {
  const sessionId = apiClient.getSessionId();
  const revoke = sessionId ? apiClient.revokeSession(sessionId).catch(() => undefined) : Promise.resolve();
  await clearLocalSession(options.clearCache, true, false);
  await revoke;
}

export async function ensureCacheOwner(userId: string): Promise<void> {
  if (!userId) return;
  if (ownerValidationFlight) {
    if (ownerValidationFlight.userId === userId) return ownerValidationFlight.promise;
    await ownerValidationFlight.promise;
    return ensureCacheOwner(userId);
  }
  const promise = validateCacheOwner(userId).finally(() => { ownerValidationFlight = undefined; });
  ownerValidationFlight = { userId, promise };
  return promise;
}

async function validateCacheOwner(userId: string): Promise<void> {
  const storedOwner = (() => { try { return localStorage.getItem(cacheOwnerKey); } catch { return null; } })();
  if (storedOwner !== userId) {
    await wipeStorage();
    resetMemoryStores();
    try { localStorage.setItem(cacheOwnerKey, userId); } catch { /* Row-level ownership still protects retained data. */ }
  }
  if (apiClient.getUserId() !== userId) return;
  clearRevocationNotice();
  syncEngine.start();
}
