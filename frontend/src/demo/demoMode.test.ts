import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDemoMobileFrameUrl, isDemoMobileFrame } from './demoMode';

describe('isDemoMobileFrame', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    window.history.replaceState(null, '', '/');
  });

  it.each([
    ['true', '?demoFrame=mobile', true],
    ['true', '?theme=dark&demoFrame=mobile#/calendar', true],
    ['true', '?demoFrame=desktop', false],
    ['true', '?demoFrame=Mobile', false],
    ['true', '#/tasks?demoFrame=mobile', false],
    ['false', '?demoFrame=mobile', false],
    [undefined, '?demoFrame=mobile', false],
  ])('with demo mode %s and URL suffix %s returns %s', (demoMode, suffix, expected) => {
    vi.stubEnv('VITE_DEMO_MODE', demoMode);
    window.history.replaceState(null, '', `/${suffix}`);
    expect(isDemoMobileFrame()).toBe(expected);
  });
});

describe('getDemoMobileFrameUrl', () => {
  it('keeps the same origin, path, query parameters and hash route', () => {
    expect(getDemoMobileFrameUrl('https://example.test/demo/?theme=dark#/calendar'))
      .toBe('https://example.test/demo/?theme=dark&demoFrame=mobile#/calendar');
  });

  it('replaces an existing preview parameter', () => {
    expect(getDemoMobileFrameUrl('https://example.test/?demoFrame=desktop&demoFrame=mobile'))
      .toBe('https://example.test/?demoFrame=mobile');
  });
});
