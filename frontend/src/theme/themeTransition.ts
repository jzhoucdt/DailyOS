const dissolveClass = 'theme-view-transition';
const fallbackClass = 'theme-color-transition';
const durationMs = 360;
let activeTransition: ViewTransition | undefined;
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
let revision = 0;

export function applyThemeWithTransition(apply: () => void, animate = true): void {
  const root = document.documentElement;
  const nextRevision = ++revision;
  const applyLatest = () => {
    if (revision === nextRevision) apply();
  };
  activeTransition?.skipTransition();
  activeTransition = undefined;
  clearTimeout(fallbackTimer);

  if (!animate || document.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    root.classList.remove(dissolveClass, fallbackClass);
    applyLatest();
    return;
  }

  if (typeof document.startViewTransition === 'function') {
    root.classList.remove(fallbackClass);
    root.classList.add(dissolveClass);
    try {
      const transition = document.startViewTransition(applyLatest);
      activeTransition = transition;
      const cleanUp = () => {
        if (activeTransition !== transition) return;
        activeTransition = undefined;
        root.classList.remove(dissolveClass);
      };
      void transition.ready.catch(() => undefined);
      void transition.updateCallbackDone.catch(() => undefined);
      void transition.finished.then(cleanUp, cleanUp);
      return;
    } catch { /* Continue with the CSS fallback. */ }
  }

  root.classList.remove(dissolveClass);
  if (!root.classList.contains(fallbackClass)) {
    root.classList.add(fallbackClass);
    // Let the browser compute the transition properties with the old palette before writing the new one.
    void root.offsetWidth;
  }
  applyLatest();
  fallbackTimer = setTimeout(() => root.classList.remove(fallbackClass), durationMs);
}
