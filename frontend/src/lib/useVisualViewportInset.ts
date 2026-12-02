import { useEffect, useRef, useState, type RefObject } from 'react';

export interface VisualViewportInset {
  /** Pixels at the bottom of the layout viewport covered by the soft keyboard (0 when closed). */
  keyboardInset: number;
  keyboardOpen: boolean;
  /** Max height a bottom sheet may use while the keyboard is open, so it never overflows off the top. */
  availableHeight: number | undefined;
}

const closed: VisualViewportInset = { keyboardInset: 0, keyboardOpen: false, availableHeight: undefined };

function measure(): VisualViewportInset {
  const vv = window.visualViewport;
  if (!vv) return closed;
  const keyboardInset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
  if (keyboardInset < 80) return closed;
  return { keyboardInset, keyboardOpen: true, availableHeight: Math.max(160, Math.round(vv.height - 24)) };
}

export function useVisualViewportInset(): VisualViewportInset {
  const [state, setState] = useState<VisualViewportInset>(measure);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setState((previous) => {
      const next = measure();
      return previous.keyboardInset === next.keyboardInset && previous.availableHeight === next.availableHeight ? previous : next;
    });
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return state;
}

/**
 * Focuses `ref` ~120ms after mount (instead of raw autoFocus, which races the sheet animation and the keyboard),
 * then keeps the field visible whenever the keyboard inset changes.
 */
export function useKeyboardAwareFocus(ref: RefObject<HTMLElement | null>, keyboardInset: number, enabled = true, delay = 120) {
  const first = useRef(true);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [ref, enabled, delay]);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const el = ref.current;
    if (!enabled || !el || !keyboardInset) return;
    const active = document.activeElement;
    const target = active instanceof HTMLElement && el.parentElement?.closest('[role=dialog]')?.contains(active) ? active : el;
    const timer = window.setTimeout(() => target.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), 60);
    return () => window.clearTimeout(timer);
  }, [ref, enabled, keyboardInset]);
}
