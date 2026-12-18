import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAuthDevice, getClientId } from './authDevice';

const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const clientIdKey = 'dailyos.client_id';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.removeItem(clientIdKey);
});

describe('getAuthDevice', () => {
  it.each([
    ['Windows NT 10.0', 'Windows', 'windows'],
    ['Macintosh; Intel Mac OS X 10_15_7', 'macOS', 'macos'],
    ['X11; Linux x86_64', 'Linux', 'linux'],
  ])('labels the Tauri desktop build with %s', (agent, os, platform) => {
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke: vi.fn() });
    vi.stubGlobal('navigator', { userAgent: agent });
    expect(getAuthDevice()).toEqual({ device_name: `DailyOS Desktop (${os})`, platform });
  });

  it('uses the Capacitor runtime to identify Android', () => {
    vi.stubGlobal('Capacitor', { getPlatform: () => 'android' });
    expect(getAuthDevice()).toEqual({ device_name: 'DailyOS Android', platform: 'android' });
  });

  it.each([
    ['Android Chrome/130.0 Mobile Safari/537.36', ' (Chrome)'],
    ['Chrome/130.0 Safari/537.36 Edg/130.0', ' (Edge)'],
    ['Firefox/130.0', ' (Firefox)'],
    ['Version/18.0 Mobile Safari/605.1', ' (Safari)'],
    ['Chrome/130.0 Mobile Safari/537.36 OPR/114.0', ''],
    ['', ''],
  ])('labels %s as a web session', (agent, suffix) => {
    vi.stubGlobal('navigator', { userAgent: agent });
    expect(getAuthDevice()).toEqual({ device_name: `DailyOS Web${suffix}`, platform: 'web' });
  });
});

describe('getClientId', () => {
  it('stores a UUID and reuses it after reloading the helper', async () => {
    const id = getClientId();
    expect(id).toMatch(uuid);
    expect(localStorage.getItem(clientIdKey)).toBe(id);
    vi.resetModules();
    const reloaded = await import('./authDevice');
    expect(reloaded.getClientId()).toBe(id);
  });

  it('keeps a UUID in memory when browser storage is blocked', () => {
    const storage = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('blocked');
    });
    const id = getClientId();
    expect(id).toMatch(uuid);
    expect(getClientId()).toBe(id);
    storage.mockRestore();
    expect(getClientId()).toBe(id);
    expect(localStorage.getItem(clientIdKey)).toBe(id);
  });

  it('creates a UUID from getRandomValues when randomUUID is unavailable', () => {
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => bytes.fill(17) });
    expect(getClientId()).toBe('11111111-1111-4111-9111-111111111111');
  });

  it('omits the persistent identifier and supplies a web label outside the browser', () => {
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('navigator', undefined);
    expect(getClientId()).toBeUndefined();
    expect(getAuthDevice()).toEqual({ device_name: 'DailyOS Web', platform: 'web' });
  });
});
