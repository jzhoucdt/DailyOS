import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyThemeWithTransition } from './themeTransition';

function installViewTransition(start: (update: () => void) => ViewTransition): void {
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: start });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
});

afterEach(() => {
  applyThemeWithTransition(() => {}, false);
  Reflect.deleteProperty(document, 'startViewTransition');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('theme transitions', () => {
  it('applies the initial theme and reduced motion changes synchronously', () => {
    const start = vi.fn();
    installViewTransition(start);
    const apply = vi.fn();
    applyThemeWithTransition(apply, false);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    applyThemeWithTransition(apply);
    expect(apply).toHaveBeenCalledTimes(2);
    expect(start).not.toHaveBeenCalled();
    expect(document.documentElement.className).toBe('');
  });

  it('uses the browser snapshot callback and discards a superseded callback', async () => {
    const callbacks: (() => void)[] = [];
    const skipTransition = vi.fn();
    const complete = Promise.resolve();
    installViewTransition((update) => {
      callbacks.push(update);
      return { skipTransition, ready: complete, updateCallbackDone: complete, finished: complete, types: new Set<string>() };
    });
    const old = vi.fn();
    const latest = vi.fn();
    applyThemeWithTransition(old);
    applyThemeWithTransition(latest);
    expect(document.documentElement.classList.contains('theme-view-transition')).toBe(true);
    expect(skipTransition).toHaveBeenCalledOnce();
    expect(latest).not.toHaveBeenCalled();
    callbacks.forEach((update) => update());
    expect(old).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledOnce();
    await complete;
    expect(document.documentElement.classList.contains('theme-view-transition')).toBe(false);
  });

  it('falls back to timed CSS color transitions if the browser API is unavailable', () => {
    const apply = vi.fn();
    applyThemeWithTransition(apply);
    expect(apply).toHaveBeenCalledOnce();
    expect(document.documentElement.classList.contains('theme-color-transition')).toBe(true);
    vi.advanceTimersByTime(360);
    expect(document.documentElement.classList.contains('theme-color-transition')).toBe(false);
  });
});
