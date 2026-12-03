import type { SectionId } from '../settings/sections';

type MobileHistoryEntry =
  | { page: 'more' }
  | { page: 'settings' }
  | { page: 'settings-detail'; section: SectionId };

const navigationEvent = 'dailyos:navigation';

export function subscribeNavigation(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  window.addEventListener('popstate', onChange);
  window.addEventListener(navigationEvent, onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(navigationEvent, onChange);
  };
}

export function getMobileHistory(): MobileHistoryEntry | null {
  return window.history.state?.dailyosMobileNavigation ?? null;
}

export function pushMobileHistory(entry: MobileHistoryEntry, url = window.location.href) {
  window.history.pushState({ dailyosMobileNavigation: entry }, '', url);
  // pushState does not emit popstate or hashchange.
  window.dispatchEvent(new Event(navigationEvent));
}
