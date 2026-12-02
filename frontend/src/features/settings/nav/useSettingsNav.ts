import { useCallback, useEffect, useMemo, useReducer } from 'react';
import type { SectionId, SectionMeta } from '../sections';
import { createNavState, resolveSelected, settingsNavReducer } from './settingsNav';

const wideQuery = '(min-width: 768px)';

function getWide(): boolean {
  return window.matchMedia?.(wideQuery).matches ?? window.innerWidth >= 768;
}

type BackListener = { remove: () => void | Promise<void> };
type AppPlugin = { addListener?: (event: string, callback: () => void) => Promise<BackListener> | BackListener };

function appPlugin(): AppPlugin | undefined {
  return (window as Window & { Capacitor?: { Plugins?: Record<string, AppPlugin | undefined> } }).Capacitor?.Plugins?.App;
}

/** Thin wrapper only: registers the Android hardware back key while the settings page can consume it. Needs a real-device regression. */
function useHardwareBack(active: boolean, onBack: () => void) {
  useEffect(() => {
    if (!active) return undefined;
    const plugin = appPlugin();
    if (typeof plugin?.addListener !== 'function') return undefined;
    let cancelled = false;
    let handle: BackListener | undefined;
    void Promise.resolve(plugin.addListener('backButton', onBack)).then((listener) => {
      if (cancelled) void listener.remove();
      else handle = listener;
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      if (handle) void handle.remove();
    };
  }, [active, onBack]);
}

export function useSettingsNav(visible: readonly SectionMeta[]) {
  const [state, dispatch] = useReducer(settingsNavReducer, undefined, () => createNavState(getWide()));

  useEffect(() => {
    const media = window.matchMedia?.(wideQuery);
    const sync = () => dispatch({ type: 'VIEWPORT', isWide: getWide() });
    sync();
    if (media) {
      media.addEventListener?.('change', sync);
      return () => media.removeEventListener?.('change', sync);
    }
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, []);

  const selected = useMemo(() => resolveSelected(state.selected, visible, state.isWide), [state.selected, state.isWide, visible]);

  const open = useCallback((id: SectionId) => dispatch({ type: 'OPEN', id }), []);
  const back = useCallback(() => dispatch({ type: 'BACK' }), []);

  const canConsumeBack = !state.isWide && selected !== null;
  useHardwareBack(canConsumeBack, back);

  return { selected, isWide: state.isWide, open, back };
}
