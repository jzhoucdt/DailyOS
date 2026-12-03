export function isDemoMode(): boolean {
  return import.meta.env.VITE_DEMO_MODE === 'true';
}

export function isDemoMobileFrame(): boolean {
  return isDemoMode() && new URLSearchParams(window.location.search).get('demoFrame') === 'mobile';
}

export function getDemoMobileFrameUrl(href = window.location.href): string {
  const url = new URL(href);
  url.searchParams.set('demoFrame', 'mobile');
  return url.href;
}

export const demoCachePrefix = 'dailyos-demo:';

export function demoLocalKey(key: string): string {
  return isDemoMode() ? `${demoCachePrefix}${key}` : key;
}
