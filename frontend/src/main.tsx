import './polyfills';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './workspace.css';
import App from './App';
import { DemoShell } from './demo/DemoShell';
import { isDemoMobileFrame, isDemoMode } from './demo/demoMode';
import { prepareDemoWorkspace, watchDemoReset } from './demo/demoWorkspace';
import { getLocale, initializeI18n, useI18nStore } from './i18n';
import { startLanguageSync } from './i18n/languageSync';
import { apiClient } from './lib/apiClient';
import { syncEngine } from './storage/syncEngine';
import { startCustomThemeSync } from './theme/customThemeSync';

const root = document.getElementById('root');
if (!root) throw new Error('DailyOS root element is missing');

function startApp(root: HTMLElement) {
  const stopI18n = initializeI18n();
  const stopDemoReset = isDemoMode() ? watchDemoReset() : undefined;

  if (!isDemoMode() && !document.getElementById('dailyos-fonts')) {
    const fonts = document.createElement('link');
    fonts.id = 'dailyos-fonts';
    fonts.rel = 'stylesheet';
    fonts.href = 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Noto+Sans+SC:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap';
    document.head.append(fonts);
  }

  const boot = window as unknown as {
    __DAILYOS_SHOW_BOOT_ERROR__?: (error: unknown) => void;
    __DAILYOS_BOOT_SUCCEEDED__?: () => void;
  };
  try {
    createRoot(root).render(
      <StrictMode>
        {isDemoMode() && !isDemoMobileFrame() ? <DemoShell /> : <App />}
      </StrictMode>,
    );
    boot.__DAILYOS_BOOT_SUCCEEDED__?.();
  } catch (error) {
    console.error('DailyOS failed to mount.', error);
    boot.__DAILYOS_SHOW_BOOT_ERROR__?.(error);
    stopI18n();
    stopDemoReset?.();
    return;
  }

  let stopThemeSync = () => {};
  let stopLanguageSync = () => {};
  const unsubscribe = apiClient.subscribeSession((authenticated) => {
    stopThemeSync();
    stopLanguageSync();
    syncEngine.stop();
    if (authenticated) {
      const userId = apiClient.getUserId();
      if (userId) {
        const scope = JSON.stringify([apiClient.resolveUrl('').href, userId]);
        stopThemeSync = startCustomThemeSync(apiClient, scope);
        stopLanguageSync = startLanguageSync(apiClient, scope);
      }
      syncEngine.start();
    } else useI18nStore.getState().selectScope(null);
    void syncEngine.syncNativeOutbox();
  });

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      unsubscribe();
      stopThemeSync();
      stopLanguageSync();
      stopI18n();
      stopDemoReset?.();
      syncEngine.stop();
    });
  }

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((error: unknown) => {
      console.warn('DailyOS could not enable offline app loading.', error);
    });
  }
}

if (isDemoMode()) {
  void prepareDemoWorkspace().then(() => startApp(root), (error: unknown) => {
    console.error('DailyOS demo bootstrap failed:', error);
    const message = document.createElement('p');
    message.setAttribute('role', 'alert');
    message.textContent = getLocale() === 'zh-CN'
      ? '无法启动演示，请允许浏览器存储并刷新页面。'
      : 'Could not start the demo. Allow browser storage and reload the page.';
    root.append(message);
  });
} else startApp(root);
