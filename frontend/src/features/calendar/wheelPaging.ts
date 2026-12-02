/** Horizontal wheel (Windows tilt / side-scroll wheel, trackpad sideways scroll) -> calendar paging. A tiny pure state machine so it can be unit-tested. */
export const WHEEL_PAGE_THRESHOLD = 24;
export const WHEEL_PAGE_COOLDOWN_MS = 180;
export const WHEEL_ACCUM_RESET_MS = 140;

const LINE_PX = 16;
const PAGE_PX = 800;

export type WheelPageState = { accum: number; lastAt: number; cooldownUntil: number };
export type WheelPageInput = { deltaX: number; deltaY: number; deltaMode?: number; ctrlKey?: boolean; metaKey?: boolean };
/** handled: this is horizontal paging input (caller should preventDefault). page: direction to page, 0 = not yet / suppressed. */
export type WheelPageResult = { handled: boolean; page: -1 | 0 | 1 };

export const createWheelPageState = (): WheelPageState => ({ accum: 0, lastAt: -Infinity, cooldownUntil: -Infinity });

const toPixels = (delta: number, mode = 0) => (mode === 1 ? delta * LINE_PX : mode === 2 ? delta * PAGE_PX : delta);

/** 'default': positive deltaX (side wheel rolled right) -> next page. 'reversed' (traditional): negative deltaX -> next page, like the swipe handlers. */
export type WheelDirection = 'default' | 'reversed';

export function wheelPageStep(state: WheelPageState, input: WheelPageInput, now: number, direction: WheelDirection = 'default'): WheelPageResult {
  if (input.ctrlKey || input.metaKey) return { handled: false, page: 0 };
  const dx = toPixels(input.deltaX, input.deltaMode);
  const dy = toPixels(input.deltaY, input.deltaMode);
  if (Math.abs(dx) <= Math.abs(dy)) {
    state.accum = 0;
    return { handled: false, page: 0 };
  }
  if (now < state.cooldownUntil) {
    state.lastAt = now;
    return { handled: true, page: 0 };
  }
  if (now - state.lastAt > WHEEL_ACCUM_RESET_MS) state.accum = 0;
  state.lastAt = now;
  state.accum += dx;
  if (Math.abs(state.accum) < WHEEL_PAGE_THRESHOLD) return { handled: true, page: 0 };
  const page = (state.accum < 0) === (direction === 'reversed') ? 1 : -1;
  state.accum = 0;
  state.cooldownUntil = now + WHEEL_PAGE_COOLDOWN_MS;
  return { handled: true, page };
}
