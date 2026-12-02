import { describe, expect, it } from 'vitest';
import {
  createWheelPageState, wheelPageStep, WHEEL_PAGE_COOLDOWN_MS, WHEEL_PAGE_THRESHOLD, type WheelPageInput,
} from './wheelPaging';

const wheel = (deltaX: number, deltaY = 0, extra: Partial<WheelPageInput> = {}): WheelPageInput => ({ deltaX, deltaY, ...extra });

describe('wheelPageStep', () => {
  it('leaves vertical wheel to native scrolling', () => {
    const state = createWheelPageState();
    expect(wheelPageStep(state, wheel(5, 120), 0)).toEqual({ handled: false, page: 0 });
    expect(wheelPageStep(state, wheel(0, 0), 10)).toEqual({ handled: false, page: 0 });
  });

  it('ignores ctrl/meta wheel so zoom keeps working', () => {
    const state = createWheelPageState();
    expect(wheelPageStep(state, wheel(-200, 0, { ctrlKey: true }), 0)).toEqual({ handled: false, page: 0 });
    expect(wheelPageStep(state, wheel(-200, 0, { metaKey: true }), 0)).toEqual({ handled: false, page: 0 });
  });

  it('default direction: positive deltaX -> next page (1), negative deltaX -> previous page (-1)', () => {
    expect(wheelPageStep(createWheelPageState(), wheel(WHEEL_PAGE_THRESHOLD), 0)).toEqual({ handled: true, page: 1 });
    expect(wheelPageStep(createWheelPageState(), wheel(-WHEEL_PAGE_THRESHOLD), 0)).toEqual({ handled: true, page: -1 });
  });

  it('reversed direction keeps the traditional mapping: negative deltaX -> 1, positive deltaX -> -1', () => {
    expect(wheelPageStep(createWheelPageState(), wheel(-WHEEL_PAGE_THRESHOLD), 0, 'reversed')).toEqual({ handled: true, page: 1 });
    expect(wheelPageStep(createWheelPageState(), wheel(WHEEL_PAGE_THRESHOLD), 0, 'reversed')).toEqual({ handled: true, page: -1 });
  });

  it('accumulates small deltas before paging', () => {
    const state = createWheelPageState();
    expect(wheelPageStep(state, wheel(10), 0)).toEqual({ handled: true, page: 0 });
    expect(wheelPageStep(state, wheel(10), 20)).toEqual({ handled: true, page: 0 });
    expect(wheelPageStep(state, wheel(10), 40)).toEqual({ handled: true, page: 1 });
  });

  it('drops stale accumulation after a pause', () => {
    const state = createWheelPageState();
    expect(wheelPageStep(state, wheel(20), 0).page).toBe(0);
    expect(wheelPageStep(state, wheel(20), 1000).page).toBe(0);
  });

  it('suppresses repeated pages inside the cooldown window and resumes afterwards', () => {
    const state = createWheelPageState();
    expect(wheelPageStep(state, wheel(100), 0).page).toBe(1);
    expect(wheelPageStep(state, wheel(100), 50)).toEqual({ handled: true, page: 0 });
    expect(wheelPageStep(state, wheel(100), WHEEL_PAGE_COOLDOWN_MS - 1)).toEqual({ handled: true, page: 0 });
    expect(wheelPageStep(state, wheel(100), WHEEL_PAGE_COOLDOWN_MS + 1).page).toBe(1);
  });

  it('normalizes line-mode deltas to pixels', () => {
    expect(wheelPageStep(createWheelPageState(), wheel(2, 0, { deltaMode: 1 }), 0).page).toBe(1);
  });
});
