import type { ApiClient } from '../lib/apiClient';
import { isDemoMode } from '../demo/demoMode';
import { useI18nStore } from './index';
import { isLanguagePreference } from './types';

const endpoint = '/api/v1/preferences';
const editDebounceMs = 400;
const pollMs = 30_000;

interface CloudPreferences {
  prefs_json?: { language?: unknown; language_updated_at?: unknown };
}

function cloudRevision(response: CloudPreferences) {
  const { language, language_updated_at } = response.prefs_json ?? {};
  if (!isLanguagePreference(language)) return undefined;
  const parsed = typeof language_updated_at === 'string' ? Date.parse(language_updated_at) : NaN;
  return { preference: language, updatedAt: Number.isFinite(parsed) ? parsed : null };
}

export function startLanguageSync(api: Pick<ApiClient, 'request'>, scope: string): () => void {
  const store = useI18nStore;
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let runAgain = false;

  store.getState().selectScope(scope);

  async function synchronize(): Promise<void> {
    if (signal.aborted || debounce !== undefined || (!isDemoMode() && navigator.onLine === false) || store.getState().scope !== scope) return;
    if (running) {
      runAgain = true;
      return;
    }

    running = true;
    try {
      const cloud = cloudRevision(await api.request<CloudPreferences>(endpoint, { signal, cache: 'no-store' }));
      if (signal.aborted || store.getState().scope !== scope) return;
      const { preference, updatedAt } = store.getState();
      if (cloud && (updatedAt === null || (cloud.updatedAt !== null && cloud.updatedAt >= updatedAt))) {
        store.getState().acceptCloudLanguage(scope, cloud);
        return;
      }
      if (debounce !== undefined || updatedAt === null) return;

      const response = await api.request<CloudPreferences>(endpoint, {
        method: 'PATCH', signal,
        json: { prefs_json: { language: preference, language_updated_at: new Date(updatedAt).toISOString() } },
      });
      const saved = cloudRevision(response);
      if (saved && !signal.aborted) store.getState().acceptCloudLanguage(scope, saved);
    } catch {
      // The persisted selection can retry on the next poll, edit, focus or reconnect.
    } finally {
      running = false;
      if (runAgain) {
        runAgain = false;
        void synchronize();
      }
    }
  }

  const unsubscribe = store.subscribe((state, previous) => {
    if (state.scope !== scope || state.editCount === previous.editCount) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = undefined;
      void synchronize();
    }, editDebounceMs);
  });
  const poll = setInterval(synchronize, pollMs);
  window.addEventListener('focus', synchronize);
  window.addEventListener('online', synchronize);
  void synchronize();

  return () => {
    lifecycle.abort();
    unsubscribe();
    clearTimeout(debounce);
    clearInterval(poll);
    window.removeEventListener('focus', synchronize);
    window.removeEventListener('online', synchronize);
  };
}
