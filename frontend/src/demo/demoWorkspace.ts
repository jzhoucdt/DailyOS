import { getLocale, useI18nStore, type ResolvedLocale } from '../i18n';
import { db } from '../storage/db';
import { syncEngine } from '../storage/syncEngine';
import { demoCachePrefix } from './demoMode';
import { demoStorageKey, initializeDemoState, readDemoState, resetDemoState, setDemoLanguage } from './demoStore';

let preparedGeneration: string | undefined;
const reloadDemoPage = () => window.location.reload();
/** Set when another tab re-seeded the shared workspace in a different language, so this tab adopts it instead of re-seeding back. */
export const demoKeepSeedKey = 'dailyos.demo.keepSeed';

function consumeKeptSeed(generation: string): boolean {
  try {
    const kept = globalThis.sessionStorage?.getItem(demoKeepSeedKey);
    if (kept === null || kept === undefined) return false;
    globalThis.sessionStorage?.removeItem(demoKeepSeedKey);
    return kept === generation;
  } catch {
    return false;
  }
}

export async function prepareDemoWorkspace(): Promise<void> {
  const prepare = async () => {
    const previous = readDemoState();
    const cached = await db.syncMeta.get('demo');
    if (cached?.demoGeneration === previous.cacheGeneration && await db.outbox.where('status').equals('pending').count()) {
      await syncEngine.pushOutbox();
    }
    // A pristine workspace seeded for the other entry is re-seeded in this entry's language; edits are preserved.
    const current = readDemoState();
    const seedLocale = consumeKeptSeed(current.cacheGeneration) ? current.seedLocale : getLocale();
    const { cacheGeneration } = initializeDemoState(seedLocale);
    if (cached?.demoGeneration !== cacheGeneration) {
      await db.transaction('rw', db.tables, async () => {
        await Promise.all(db.tables.map((table) => table.clear()));
      });
      await syncEngine.refreshSnapshot();
      await db.syncMeta.put({ id: 'demo', lastSeq: 0, demoGeneration: cacheGeneration });
    }
    preparedGeneration = cacheGeneration;
  };
  await (navigator.locks ? navigator.locks.request('dailyos-demo-bootstrap', prepare) : prepare());
}

export function watchDemoReset(): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== demoStorageKey && event.key !== null) return;
    const next = readDemoState();
    if (next.cacheGeneration === preparedGeneration) return;
    if (next.seedLocale !== getLocale()) {
      try { sessionStorage.setItem(demoKeepSeedKey, next.cacheGeneration); } catch { /* Re-seeding is still safe, only noisier. */ }
    }
    syncEngine.stop();
    reloadDemoPage();
  };
  window.addEventListener('storage', handleStorage);
  return () => window.removeEventListener('storage', handleStorage);
}

export async function switchDemoLanguage(locale: ResolvedLocale, reloadWorkspace: () => void | Promise<void> = reloadDemoPage): Promise<void> {
  // An optimistic edit may still be waiting for the sync debounce.
  await syncEngine.pushOutbox();
  const reseeded = setDemoLanguage(locale);
  useI18nStore.getState().setLanguage(locale);
  if (reseeded) await reloadWorkspace();
}

export async function resetDemoWorkspace(locale: ResolvedLocale, reloadWorkspace: () => void | Promise<void> = reloadDemoPage): Promise<void> {
  resetDemoState(locale);
  syncEngine.stop();
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (key?.startsWith(demoCachePrefix)) localStorage.removeItem(key);
    }
  } finally {
    await reloadWorkspace();
  }
}
