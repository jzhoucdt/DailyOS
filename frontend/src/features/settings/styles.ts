import { useSyncExternalStore } from 'react';

/** Desktop icon scale. Mobile (<768px) uses useIconScale() so icons follow the ~85% Android scale. */
export const UI_SCALE = 1.1;
export const MOBILE_ICON_SCALE = 0.85;

const mobileQuery = '(max-width: 767px)';
const isMobileViewport = () => window.matchMedia?.(mobileQuery).matches ?? window.innerWidth < 768;
function subscribeMobileViewport(callback: () => void) {
  const query = window.matchMedia?.(mobileQuery);
  query?.addEventListener?.('change', callback);
  window.addEventListener('resize', callback);
  return () => { query?.removeEventListener?.('change', callback); window.removeEventListener('resize', callback); };
}

/** Reactive icon scale for Settings: 1.1 on desktop, 1.1 x 0.85 on mobile. */
export function useIconScale() {
  const mobile = useSyncExternalStore(subscribeMobileViewport, isMobileViewport, () => false);
  return mobile ? UI_SCALE * MOBILE_ICON_SCALE : UI_SCALE;
}

export const field = 'grid min-w-0 gap-1.5 text-xs font-medium text-[color:var(--text-secondary)]';
export const input = 'w-full min-w-0 px-3 py-2 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-13 font-normal text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent)] transition-colors';
export const button = 'inline-flex w-fit min-h-9 items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap transition-all active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed';
export const primaryButton = `${button} bg-[color:var(--accent)] text-[color:var(--on-accent)] hover:opacity-90`;
export const quietButton = `${button} bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-[color:var(--text-primary)] hover:border-[#DEE0E3] dark:hover:border-[#423F39]`;
export const dangerButton = `${button} bg-[color:color-mix(in_srgb,var(--priority-high)_10%,transparent)] text-[#A44F48] dark:text-[#E4958D] hover:bg-[color:color-mix(in_srgb,var(--priority-high)_20%,transparent)]`;
export const iconButton = 'inline-grid size-8 shrink-0 place-items-center rounded-lg text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] transition-colors disabled:opacity-40';
export const caption = 'text-xs leading-relaxed text-[color:var(--text-secondary)]';
export const heading = 'text-sm font-semibold text-[color:var(--text-primary)]';
export const subsection = 'grid gap-2.5 pt-3.5 border-t border-[color:var(--border-hairline)]';
export const subtleIcon = 'grid size-8 shrink-0 place-items-center rounded-xl bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] text-[color:var(--accent)]';
export const securityRow = 'flex min-w-0 items-center gap-2.5 py-2.5 border-t border-[color:var(--border-hairline)]';

export const cardClass = 'min-w-0 rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] p-5 space-y-3.5';
export const strongText = 'text-13 font-medium text-[color:var(--text-primary)]';
export const minRow = 'min-h-[calc(52px*var(--ui-scale))]';
export const minTap = 'min-h-[calc(44px*var(--ui-scale))] min-w-[calc(44px*var(--ui-scale))]';
export const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]';
