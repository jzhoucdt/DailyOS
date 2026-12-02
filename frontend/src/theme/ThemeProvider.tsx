import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useAppearanceStore } from './appearanceStore';
import { applyCustomTheme, sameOverrides, type ThemeOverrides } from './customTheme';
import { useCustomThemeStore } from './customThemeStore';
import { applyThemeWithTransition } from './themeTransition';
import type { ThemeMode } from './themeDefaults';

const darkScheme = '(prefers-color-scheme: dark)';

function subscribeToSystemTheme(onChange: () => void): () => void {
  const media = window.matchMedia?.(darkScheme);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

function getSystemDark(): boolean {
  return window.matchMedia?.(darkScheme).matches ?? false;
}

export function useResolvedTheme(): 'light' | 'dark' {
  const theme = useAppearanceStore((state) => state.theme);
  const systemDark = useSyncExternalStore(subscribeToSystemTheme, getSystemDark);
  return theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
}

const appearanceStorageKey = 'dailyos-appearance';

/** Other windows (e.g. the desktop reminder window) share this localStorage; re-read the persisted theme when one of them changes it. */
function useCrossWindowThemeSync(): void {
  useLayoutEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === appearanceStorageKey) void useAppearanceStore.persist.rehydrate();
      useCustomThemeStore.getState().reload(event.key);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useResolvedTheme();
  const custom = useCustomThemeStore((state) => state.theme);
  const previous = useRef<{ mode: ThemeMode; overrides: ThemeOverrides }>(undefined);
  useCrossWindowThemeSync();

  useLayoutEffect(() => {
    const last = previous.current;
    if (last?.mode === theme && sameOverrides(last.overrides, custom[theme])) return;
    previous.current = { mode: theme, overrides: custom[theme] };

    applyThemeWithTransition(() => {
      const root = document.documentElement;
      root.classList.toggle('dark', theme === 'dark');
      applyCustomTheme(root, theme, custom);

      const canvas = getComputedStyle(root).getPropertyValue('--canvas').trim();
      document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute('content', canvas));
    }, last !== undefined);
  }, [theme, custom]);

  return <>{children}</>;
}
