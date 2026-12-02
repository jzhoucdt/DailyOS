import { useEffect, useRef } from 'react';

export const CLOSE_TOP_OVERLAY_EVENT = 'dailyos:close-top-overlay';
export interface CloseTopOverlayDetail { handled: boolean }

/** Open overlays register here in open order; only the last one reacts to a Back press. */
const stack: symbol[] = [];

/** Asks the topmost open overlay to close. Returns true when one handled it. */
export function dispatchCloseTopOverlay(): boolean {
  const detail: CloseTopOverlayDetail = { handled: false };
  window.dispatchEvent(new CustomEvent<CloseTopOverlayDetail>(CLOSE_TOP_OVERLAY_EVENT, { detail }));
  return detail.handled;
}

/** While `active`, close this overlay when it is the topmost one and Android Back is pressed. */
export function useCloseTopOverlay(active: boolean, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!active) return;
    const token = Symbol('overlay');
    stack.push(token);
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<CloseTopOverlayDetail>).detail;
      if (!detail || detail.handled || stack[stack.length - 1] !== token) return;
      detail.handled = true;
      close.current();
    };
    window.addEventListener(CLOSE_TOP_OVERLAY_EVENT, listener);
    return () => {
      window.removeEventListener(CLOSE_TOP_OVERLAY_EVENT, listener);
      const index = stack.indexOf(token);
      if (index >= 0) stack.splice(index, 1);
    };
  }, [active]);
}
