import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './workspace.css';
import App from './App';
import { initializeI18n, useI18nStore } from './i18n';
import { startLanguageSync } from './i18n/languageSync';
import { apiClient } from './lib/apiClient';
import { syncEngine } from './storage/syncEngine';
import { startCustomThemeSync } from './theme/customThemeSync';
import { ensureCacheOwner } from './sessionLifecycle';

const root = document.getElementById('root');
if (!root) throw new Error('DailyOS root element is missing');
const stopI18n = initializeI18n();

if (!document.getElementById('dailyos-fonts')) {
  const fonts = document.createElement('link');
  fonts.id = 'dailyos-fonts';
  fonts.rel = 'stylesheet';
  fonts.href = 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Noto+Sans+SC:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap';
  document.head.append(fonts);
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

let stopThemeSync = () => {};
let stopLanguageSync = () => {};
const unsubscribe = apiClient.subscribeSession((authenticated) => {
  stopThemeSync();
  stopLanguageSync();
  syncEngine.stop();
  if (authenticated) {
    const userId = apiClient.getUserId();
    void (async () => {
      if (userId) {
        await ensureCacheOwner(userId);
        if (apiClient.getUserId() !== userId) return;
        const scope = JSON.stringify([apiClient.resolveUrl('').href, userId]);
        stopThemeSync = startCustomThemeSync(apiClient, scope);
        stopLanguageSync = startLanguageSync(apiClient, scope);
      }
      syncEngine.start();
      void syncEngine.syncNativeOutbox();
    })();
  } else useI18nStore.getState().selectScope(null);
  if (!authenticated) void syncEngine.syncNativeOutbox();
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    unsubscribe();
    stopThemeSync();
    stopLanguageSync();
    stopI18n();
    syncEngine.stop();
  });
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((error: unknown) => {
    console.warn('DailyOS could not enable offline app loading.', error);
  });
}
