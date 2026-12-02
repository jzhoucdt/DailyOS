import { useCallback, useLayoutEffect, useRef } from 'react';

const DURATION = 220;
const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

/**
 * FLIP list animation helper (First, Last, Invert, Play).
 * Call `snapshot()` right before a state change that reorders items. When React commits the new order
 * (`orderKey` changes) every moved item glides from its old position to the new one via transform only.
 * Attach `ref(id)` to each item's root element.
 */
export function useFlipList(orderKey: string) {
  const nodes = useRef(new Map<string, HTMLElement>());
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const before = useRef<Map<string, DOMRect> | null>(null);

  const ref = useCallback((id: string) => {
    let callback = refs.current.get(id);
    if (!callback) {
      callback = (el: HTMLElement | null) => {
        if (el) nodes.current.set(id, el);
        else nodes.current.delete(id);
      };
      refs.current.set(id, callback);
    }
    return callback;
  }, []);

  const snapshot = useCallback(() => {
    const rects = new Map<string, DOMRect>();
    nodes.current.forEach((el, id) => rects.set(id, el.getBoundingClientRect()));
    before.current = rects;
  }, []);

  useLayoutEffect(() => {
    const previous = before.current;
    before.current = null;
    if (!previous) return;
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    // Drop any in-flight animation so the new layout position is measured cleanly.
    nodes.current.forEach((el) => { el.style.transition = 'none'; el.style.transform = 'none'; });
    nodes.current.forEach((el, id) => {
      const old = previous.get(id);
      if (!old) { el.style.transition = ''; el.style.transform = ''; return; }
      const next = el.getBoundingClientRect();
      const dx = old.left - next.left;
      const dy = old.top - next.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) { el.style.transition = ''; el.style.transform = ''; return; }
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      void el.offsetWidth;
      requestAnimationFrame(() => {
        el.style.transition = `transform ${DURATION}ms ${EASING}`;
        el.style.transform = 'none';
      });
      const done = (event: TransitionEvent) => {
        if (event.target !== el || event.propertyName !== 'transform') return;
        el.style.transition = '';
        el.style.transform = '';
        el.removeEventListener('transitionend', done);
      };
      el.addEventListener('transitionend', done);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey]);

  return { ref, snapshot };
}
