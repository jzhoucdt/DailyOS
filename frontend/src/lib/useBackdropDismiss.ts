import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

export function useBackdropDismiss(open: boolean, onDismiss: () => void) {
  const backdropPointerDown = useRef(false);

  useEffect(() => {
    backdropPointerDown.current = false;
    return () => { backdropPointerDown.current = false; };
  }, [open]);

  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      backdropPointerDown.current = open && event.target === event.currentTarget;
    },
    onPointerCancel() {
      backdropPointerDown.current = false;
    },
    onClick(event: MouseEvent<HTMLElement>) {
      const shouldDismiss = open && backdropPointerDown.current && event.target === event.currentTarget;
      backdropPointerDown.current = false;
      if (shouldDismiss) void onDismiss();
    },
  };
}
