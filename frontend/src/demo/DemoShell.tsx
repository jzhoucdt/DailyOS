import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import App from '../App';
import { useI18n, type ResolvedLocale } from '../i18n';
import { syncEngine } from '../storage/syncEngine';
import { useAppearanceStore } from '../theme/appearanceStore';
import { useCustomThemeStore } from '../theme/customThemeStore';
import { ThemeProvider } from '../theme/ThemeProvider';
import { DemoBanner } from './DemoBanner';
import { getDemoMobileFrameUrl } from './demoMode';
import { prepareDemoWorkspace, resetDemoWorkspace, switchDemoLanguage } from './demoWorkspace';

const desktopViewport = '(min-width: 768px)';

async function refreshWorkspace() {
  syncEngine.stop();
  try {
    await prepareDemoWorkspace();
    await useAppearanceStore.persist.rehydrate();
    useCustomThemeStore.getState().reload(null);
  } finally {
    syncEngine.start();
  }
}

export function DemoShell() {
  const { isZh } = useI18n();
  const [mobileUrl, setMobileUrl] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const viewport = window.matchMedia(desktopViewport);
    const exitMobilePreview = (event: MediaQueryListEvent) => {
      if (!event.matches) setMobileUrl(null);
    };
    viewport.addEventListener('change', exitMobilePreview);
    return () => viewport.removeEventListener('change', exitMobilePreview);
  }, []);

  async function changeWorkspace(change: typeof resetDemoWorkspace, locale: ResolvedLocale) {
    if (mobileUrl === null) return change(locale);

    const location = frame.current?.contentDocument?.location;
    // Disconnect the iframe before reloading shared data so its own reset watcher cannot race the remount.
    flushSync(() => {
      if (location?.origin === window.location.origin) setMobileUrl(getDemoMobileFrameUrl(location.href));
      setRefreshing(true);
    });
    try {
      await change(locale, refreshWorkspace);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <ThemeProvider>
      <div className="flex h-screen flex-col overflow-hidden bg-[color:var(--canvas)] supports-[height:100dvh]:h-dvh md:h-screen">
        <DemoBanner
          mobilePreview={mobileUrl !== null}
          onTogglePreview={() => setMobileUrl(mobileUrl === null ? getDemoMobileFrameUrl() : null)}
          onReset={(locale) => changeWorkspace(resetDemoWorkspace, locale)}
          onSwitchLanguage={(locale) => changeWorkspace(switchDemoLanguage, locale)}
        />
        {mobileUrl === null ? <App inDemoShell /> : (
          <div className="grid min-h-0 flex-1 place-items-center p-4">
            <div className="h-[min(844px,calc(100vh-88px))] max-h-full w-[390px] overflow-hidden rounded-[36px] border border-[color:var(--border-hairline)] bg-[color:var(--surface)] shadow-2xl supports-[height:100dvh]:h-[min(844px,calc(100dvh-88px))]">
              {!refreshing && (
                <iframe ref={frame} className="block h-full w-full border-0" src={mobileUrl} title={isZh ? '手机预览' : 'Mobile preview'} />
              )}
            </div>
          </div>
        )}
      </div>
    </ThemeProvider>
  );
}
