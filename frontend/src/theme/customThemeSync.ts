import type { ApiClient } from '../lib/apiClient';
import { isDemoMode } from '../demo/demoMode';
import { sanitizeOverrides, type ThemeOverrides } from './customTheme';
import { useCustomThemeStore } from './customThemeStore';

const themeEndpoint = '/api/v1/auth/theme';
const editDebounceMs = 400;
const pollMs = 30_000;

interface CloudTheme {
  custom_theme: { light: ThemeOverrides; dark: ThemeOverrides } | null;
  updated_at: string | null;
}

export function startCustomThemeSync(api: Pick<ApiClient, 'request'>, scope: string): () => void {
  const store = useCustomThemeStore;
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let runAgain = false;
  let pushRequested = false;

  store.getState().selectScope(scope);

  function applyCloud(response: CloudTheme): void {
    const updatedAt = Date.parse(response.updated_at ?? '');
    if (signal.aborted || !Number.isFinite(updatedAt)) return;
    store.getState().acceptCloudTheme(scope, {
      updatedAt,
      theme: {
        version: 1,
        light: sanitizeOverrides(response.custom_theme?.light),
        dark: sanitizeOverrides(response.custom_theme?.dark),
      },
    });
  }

  async function synchronize(): Promise<void> {
    if (signal.aborted || debounce !== undefined || (!isDemoMode() && navigator.onLine === false) || store.getState().scope !== scope) return;
    if (running) {
      runAgain = true;
      return;
    }

    running = true;
    try {
      const push = pushRequested;
      pushRequested = false;
      let local = store.getState();
      if (!push || local.updatedAt === null) {
        const cloud = await api.request<CloudTheme>(themeEndpoint, { signal, cache: 'no-store' });
        if (signal.aborted || store.getState().scope !== scope) return;
        const cloudTime = Date.parse(cloud.updated_at ?? '');
        local = store.getState();
        if (Number.isFinite(cloudTime) && (local.updatedAt === null || cloudTime >= local.updatedAt)) {
          applyCloud(cloud);
          return;
        }
        if (debounce !== undefined) return;
      }

      const { light, dark } = local.theme;
      if (local.updatedAt === null && !Object.keys(light).length && !Object.keys(dark).length) return;
      // An upgraded cache has no reliable edit time. It can seed an empty account without outranking real edits.
      const updated_at = new Date(local.updatedAt ?? 0).toISOString();
      const cloud = await api.request<CloudTheme>(themeEndpoint, {
        method: 'PUT',
        signal,
        json: { custom_theme: { light, dark }, updated_at },
      });
      applyCloud(cloud);
    } catch {
      // The persisted revision can retry on the next poll, focus, edit or reconnect.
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
      pushRequested = true;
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
