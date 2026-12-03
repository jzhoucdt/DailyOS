import { getLocale, languageStorageKey, useI18nStore, type ResolvedLocale } from '../i18n';
import { db } from '../storage/db';
import { syncEngine } from '../storage/syncEngine';
import { demoCachePrefix } from './demoMode';
import { demoStorageKey, initializeDemoState, readDemoState, resetDemoState, setDemoLanguage } from './demoStore';

let preparedGeneration: string | undefined;
const reloadDemoPage = () => window.location.reload();

export async function prepareDemoWorkspace(): Promise<void> {
  const prepare = async () => {
    const previous = readDemoState();
    const cached = await db.syncMeta.get('demo');
    if (cached?.demoGeneration === previous.cacheGeneration && await db.outbox.where('status').equals('pending').count()) {
      await syncEngine.pushOutbox();
    }
    const { cacheGeneration } = initializeDemoState(getLocale());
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
    if (readDemoState().cacheGeneration === preparedGeneration) return;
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
  const { preference } = useI18nStore.getState();
  resetDemoState(locale);
  syncEngine.stop();
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (key?.startsWith(demoCachePrefix)) localStorage.removeItem(key);
    }
    localStorage.setItem(languageStorageKey, preference);
  } finally {
    await reloadWorkspace();
  }
}
