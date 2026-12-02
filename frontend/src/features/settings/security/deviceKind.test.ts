import { describe, expect, it } from 'vitest';
import { getDeviceKind } from './deviceKind';

describe('getDeviceKind', () => {
  it.each([
    ['android', 'phone'],
    ['iOS', 'phone'],
    ['Windows 11', 'desktop'],
    ['macOS', 'desktop'],
    ['linux', 'desktop'],
    ['web', 'browser'],
    ['Chrome', 'browser'],
  ] as const)('maps %s to %s', (platform, kind) => {
    expect(getDeviceKind(platform)).toBe(kind);
  });

  it('falls back to generic for unknown, empty or missing platforms', () => {
    expect(getDeviceKind('toaster-os')).toBe('generic');
    expect(getDeviceKind('')).toBe('generic');
    expect(getDeviceKind(undefined)).toBe('generic');
    expect(getDeviceKind(null)).toBe('generic');
  });
});
