import { useI18n } from '../i18n';
import { animate, AnimatePresence, motion, useIsPresent, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useSheetFocus } from './sheetFocus';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';

interface Props {
  open: boolean;
  onDismiss: () => void | Promise<void>;
  title?: string;
  children: ReactNode;
  className?: string;
  placement?: 'side' | 'bottom';
  initialFocus?: boolean;
  subtleBackdrop?: boolean;
}

interface Drag {
  id: number;
  startY: number;
  lastY: number;
  time: number;
  velocity: number;
  extra: number;
  viewport: number;
}

const spring = { type: 'spring', stiffness: 420, damping: 32 } as const;
const mobileQuery = '(width < 768px)';
const viewportHeight = () => window.visualViewport?.height ?? (document.documentElement.clientHeight || window.innerHeight);

export function HalfSheet({ open, ...props }: Props) {
  if (typeof document === 'undefined') return null;
  return createPortal(<AnimatePresence>{open && <Panel key="half-sheet" {...props} />}</AnimatePresence>, document.body);
}

function Panel({ onDismiss, title, children, className, placement = 'side', initialFocus = true, subtleBackdrop = false }: Omit<Props, 'open'>) {
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const present = useIsPresent();
  const [compact, setCompact] = useState(() => window.matchMedia?.(mobileQuery).matches ?? window.innerWidth < 768);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const closing = useRef(false);
  const skipClick = useRef(false);
  const animation = useRef<{ stop: () => void } | null>(null);
  const extra = useMotionValue(0);
  const height = useTransform(extra, (delta) => `calc(52dvh + ${Math.max(0, delta)}px)`);
  const bottom = useTransform(extra, (delta) => Math.min(0, delta));
  const bottomPlacement = compact || placement === 'bottom';

  function settle(nextExpanded: boolean) {
    setExpanded(nextExpanded);
    animation.current?.stop();
    const nextHeight = nextExpanded ? viewportHeight() * .4 : 0;
    if (reduced) extra.set(nextHeight);
    else animation.current = animate(extra, nextHeight, spring);
  }

  async function dismiss() {
    if (closing.current || !present) return;
    closing.current = true;
    setError(false);
    try {
      await onDismiss();
    } catch {
      setError(true);
    } finally {
      closing.current = false;
      settle(expanded);
    }
  }

  function begin(id: number, y: number, time: number, handle = false) {
    if (!compact || !present || closing.current || drag.current || (!handle && (scroll.current?.scrollTop ?? 0) > 0)) return false;
    animation.current?.stop();
    drag.current = { id, startY: y, lastY: y, time, velocity: 0, extra: extra.get(), viewport: viewportHeight() };
    return true;
  }

  function move(id: number, y: number, time: number) {
    const current = drag.current;
    if (!current || current.id !== id) return;
    const elapsed = time - current.time;
    if (elapsed > 0) {
      const velocity = (y - current.lastY) / elapsed * 1000;
      current.velocity = elapsed > 90 ? velocity : current.velocity * .35 + velocity * .65;
    }
    current.lastY = y;
    current.time = time;
    const limit = current.viewport * .4;
    const desired = current.extra - (y - current.startY);
    extra.set(Math.max(-current.viewport * .52, desired > limit ? limit + (desired - limit) * .18 : desired));
  }

  function finish(id: number, time: number, cancel = false) {
    const current = drag.current;
    if (!current || current.id !== id) return;
    drag.current = null;
    const distance = current.lastY - current.startY;
    const velocity = time - current.time > 90 ? 0 : current.velocity;
    if (!cancel && (scroll.current?.scrollTop ?? 0) <= 0 &&
        (velocity > 600 || distance > .35 * (current.viewport * .52 + current.extra))) {
      void dismiss();
      return;
    }
    settle(!cancel && Math.abs(distance) > 12
      ? velocity < -300 || (velocity <= 300 && extra.get() > current.viewport * .2)
      : expanded);
  }

  const methods = useRef({ begin, move, finish });
  methods.current = { begin, move, finish };
  useSheetFocus(panel, present, () => { void dismiss(); }, initialFocus);
  useCloseTopOverlay(present, () => { void dismiss(); });

  useEffect(() => {
    const media = window.matchMedia?.(mobileQuery);
    if (!media) return;
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const resize = () => {
      if (drag.current) return;
      animation.current?.stop();
      extra.set(compact && expanded ? viewportHeight() * .4 : 0);
    };
    window.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('resize', resize);
    };
  }, [compact, expanded, extra]);

  useEffect(() => () => animation.current?.stop(), []);

  useEffect(() => {
    const node = scroll.current;
    if (!compact || !node) return;
    let touch: { id: number; x: number; y: number; pulled: boolean } | null = null;
    const start = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        if (touch?.pulled) methods.current.finish(touch.id, event.timeStamp, true);
        touch = null;
        return;
      }
      if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true]')) return;
      const point = event.touches[0]!;
      touch = { id: point.identifier, x: point.clientX, y: point.clientY, pulled: false };
    };
    const moveTouch = (event: TouchEvent) => {
      if (event.touches.length !== 1 || !touch) return;
      const point = event.touches[0]!;
      if (point.identifier !== touch.id) return;
      if (!touch.pulled) {
        if (node.scrollTop > 0 || point.clientY <= touch.y) {
          touch.x = point.clientX;
          touch.y = point.clientY;
          return;
        }
        if (point.clientY - touch.y < 6 || point.clientY - touch.y < Math.abs(point.clientX - touch.x)) return;
        touch.pulled = event.cancelable && methods.current.begin(touch.id, touch.y, event.timeStamp - 16);
      }
      if (touch.pulled) {
        if (event.cancelable) event.preventDefault();
        methods.current.move(touch.id, point.clientY, event.timeStamp);
      }
    };
    const end = (event: TouchEvent) => {
      if (touch?.pulled) methods.current.finish(touch.id, event.timeStamp, event.type === 'touchcancel');
      touch = null;
    };
    node.addEventListener('touchstart', start, { passive: true });
    node.addEventListener('touchmove', moveTouch, { passive: false });
    node.addEventListener('touchend', end);
    node.addEventListener('touchcancel', end);
    return () => {
      node.removeEventListener('touchstart', start);
      node.removeEventListener('touchmove', moveTouch);
      node.removeEventListener('touchend', end);
      node.removeEventListener('touchcancel', end);
    };
  }, [compact]);

  function pointerDown(event: PointerEvent<HTMLButtonElement>) {
    skipClick.current = false;
    if (event.button === 0 && begin(event.pointerId, event.clientY, event.timeStamp, true)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }

  const centered = !compact && placement === 'bottom';
  const offscreen = centered ? { opacity: 0, y: 12, scale: .97 }
    : bottomPlacement ? { y: '100%' }
    : subtleBackdrop ? { x: '100%', opacity: 0 } : { x: '100%' };
  return <div className={`fixed inset-0 z-[45] pointer-events-none ${centered ? 'flex items-center justify-center p-4' : ''}`} inert={!present}>
    <motion.div className={`absolute inset-0 pointer-events-auto ${subtleBackdrop ? 'bg-[color:color-mix(in_srgb,var(--text-primary)_18%,transparent)]' : 'bg-[color:color-mix(in_srgb,var(--text-primary)_35%,transparent)] backdrop-blur-sm'}`} aria-hidden="true"
      initial={{ opacity: 0 }} animate={{ opacity: expanded ? .35 : 1 }} exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : .18 }} onClick={() => void dismiss()} />
    <motion.section ref={panel} role="dialog" aria-modal="true" aria-label={title ?? t('tasks.details')} data-sheet-dialog="45" tabIndex={-1}
      className={`${centered ? 'relative' : 'absolute'} pointer-events-auto flex flex-col overflow-hidden border border-[color:var(--border-hairline)] bg-[color:var(--surface)] text-[color:var(--text-primary)] shadow-[var(--card-shadow)] focus:outline-none ${centered
        ? 'my-auto w-full max-h-[86dvh] max-w-[440px] rounded-2xl shadow-2xl'
        : bottomPlacement
        ? 'inset-x-0 bottom-0 mx-auto w-full max-h-[92dvh] max-w-[640px] rounded-t-2xl border-b-0'
        : 'inset-y-0 right-0 w-[min(30rem,calc(100vw-3rem))] rounded-tl-2xl'} ${className ?? ''}`}
      initial={reduced ? false : offscreen} animate={{ x: 0, y: 0, opacity: 1, scale: 1 }} exit={reduced ? { opacity: 0 } : offscreen}
      transition={reduced ? { duration: 0 } : spring}
      style={compact ? { height, bottom } : centered ? undefined : bottomPlacement ? { height: 'min(82dvh, 740px)' } : undefined}>
      {compact && <button type="button" className="grid min-h-7 w-full shrink-0 touch-none place-items-center active:scale-[0.97]"
        aria-label={expanded ? t('tasks.collapseDetails') : t('tasks.expandDetails')} aria-expanded={expanded}
        onClick={(event) => { if (!skipClick.current || event.detail === 0) settle(!expanded); }}
        onPointerDown={pointerDown} onPointerMove={(event) => {
          if (drag.current && Math.abs(event.clientY - drag.current.startY) > 6) skipClick.current = true;
          move(event.pointerId, event.clientY, event.timeStamp);
        }} onPointerUp={(event) => finish(event.pointerId, event.timeStamp)}
        onPointerCancel={(event) => finish(event.pointerId, event.timeStamp, true)}
        onLostPointerCapture={(event) => finish(event.pointerId, event.timeStamp, true)}>
        <span className="h-1 w-9 rounded-full bg-[#A9ADB6] dark:bg-[color:var(--text-muted)]" />
      </button>}
      {error && <p role="alert" className="px-4 py-1.5 text-xs text-[color:var(--priority-high)]">{t('tasks.saveFailed')}</p>}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain [scrollbar-width:none] pb-[env(safe-area-inset-bottom)]" ref={scroll}>{children}</div>
    </motion.section>
  </div>;
}
