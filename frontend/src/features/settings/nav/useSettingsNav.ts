import { useCallback, useEffect, useMemo, useReducer } from 'react';
import type { SectionId, SectionMeta } from '../sections';
import { createNavState, resolveSelected, settingsNavReducer } from './settingsNav';

const wideQuery = '(min-width: 768px)';

function getWide(): boolean {
  return window.matchMedia?.(wideQuery).matches ?? window.innerWidth >= 768;
}

export interface SettingsNavigation {
  selected: SectionId | null;
  open: (id: SectionId) => void;
  back: () => void;
  backToPrevious?: () => void;
}

export function useSettingsNav(visible: readonly SectionMeta[], navigation?: SettingsNavigation) {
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

  const mobileNavigation = state.isWide ? undefined : navigation;
  const selectedId = mobileNavigation ? mobileNavigation.selected : state.selected ?? navigation?.selected ?? null;
  const selected = useMemo(() => resolveSelected(selectedId, visible, state.isWide), [selectedId, state.isWide, visible]);
  const open = useCallback((id: SectionId) => dispatch({ type: 'OPEN', id }), []);
  const back = useCallback(() => dispatch({ type: 'BACK' }), []);

  return { selected, isWide: state.isWide, open: mobileNavigation?.open ?? open, back: mobileNavigation?.back ?? back };
}
