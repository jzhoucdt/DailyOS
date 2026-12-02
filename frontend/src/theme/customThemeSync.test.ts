import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiRequestOptions } from '../lib/apiClient';
import { customThemeStorageKey, emptyCustomTheme, saveCustomTheme, themeVarsCacheKey } from './customTheme';
import { useCustomThemeStore } from './customThemeStore';
import { startCustomThemeSync } from './customThemeSync';

const now = '2026-03-01T10:00:00.000Z';
const then = '2026-02-28T10:00:00.000Z';
const blankCloud = { custom_theme: null, updated_at: null };
const cloud = (updated_at: string, light = {}, dark = {}) => ({ custom_theme: { light, dark }, updated_at });
const store = useCustomThemeStore;

const request = vi.fn<(path: string, options?: ApiRequestOptions) => Promise<unknown>>();
const api = { request: request as ApiClient['request'] };
let stop = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  localStorage.clear();
  store.getState().reload(null);
  request.mockReset();
  request.mockImplementation(async (_path, options) => options?.method === 'PUT' ? options.json : blankCloud);
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe('custom theme cloud sync', () => {
  it('pulls at sign-in and on focus, keeping both palettes and the first-paint cache current', async () => {
    request.mockResolvedValueOnce(cloud(then, { canvas: '#FAFAFA' }, { canvas: '#121212' }));
    stop = startCustomThemeSync(api, 'account-a');
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().theme).toEqual({ version: 1, light: { canvas: '#FAFAFA' }, dark: { canvas: '#121212' } });
    expect(JSON.parse(localStorage.getItem(themeVarsCacheKey) ?? '{}').dark['--canvas']).toBe('#121212');

    request.mockResolvedValueOnce(cloud(now));
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().theme).toEqual(emptyCustomTheme());
    expect(localStorage.getItem(themeVarsCacheKey)).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('coalesces edits and uploads the final reset with a newer revision', async () => {
    stop = startCustomThemeSync(api, 'account-a');
    await vi.advanceTimersByTimeAsync(0);
    store.getState().setColor('light', 'accent', '#123456');
    await vi.advanceTimersByTimeAsync(200);
    store.getState().setColor('dark', 'accent', '#234567');
    await vi.advanceTimersByTimeAsync(399);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenLastCalledWith('/api/v1/auth/theme', expect.objectContaining({
      method: 'PUT',
      json: cloud('2026-03-01T10:00:00.200Z', { accent: '#123456' }, { accent: '#234567' }),
    }));

    store.getState().resetMode('light');
    store.getState().resetMode('dark');
    await vi.advanceTimersByTimeAsync(400);
    expect(request).toHaveBeenLastCalledWith('/api/v1/auth/theme', expect.objectContaining({
      method: 'PUT',
      json: cloud('2026-03-01T10:00:00.601Z'),
    }));
    expect(store.getState().theme).toEqual(emptyCustomTheme());
  });

  it('pushes a newer cached revision and ignores an older response after a new local edit', async () => {
    store.getState().selectScope('account-a');
    store.getState().setColor('light', 'accent', '#123456');
    request.mockResolvedValueOnce(cloud(then, { accent: '#000000' }));
    let reply: (value: unknown) => void = () => {};
    request.mockImplementationOnce(() => new Promise((resolve) => { reply = resolve; }));
    stop = startCustomThemeSync(api, 'account-a');
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenLastCalledWith('/api/v1/auth/theme', expect.objectContaining({
      method: 'PUT',
      json: cloud(now, { accent: '#123456' }),
    }));

    store.getState().setColor('light', 'accent', '#ABCDEF');
    reply(cloud(now, { accent: '#123456' }));
    await vi.advanceTimersByTimeAsync(400);
    expect(store.getState().theme.light.accent).toBe('#ABCDEF');
    expect(request).toHaveBeenLastCalledWith('/api/v1/auth/theme', expect.objectContaining({
      method: 'PUT',
      json: cloud('2026-03-01T10:00:00.001Z', { accent: '#ABCDEF' }),
    }));
  });

  it('accepts the authoritative server revision when a write loses a conflict', async () => {
    stop = startCustomThemeSync(api, 'account-a');
    await vi.advanceTimersByTimeAsync(0);
    const remoteTime = '2026-03-01T10:00:05.000Z';
    request.mockResolvedValueOnce(cloud(remoteTime, { accent: '#000000' }));
    store.getState().setColor('light', 'accent', '#ABCDEF');
    await vi.advanceTimersByTimeAsync(400);
    expect(store.getState().theme.light.accent).toBe('#000000');
    expect(store.getState().updatedAt).toBe(Date.parse(remoteTime));
  });

  it('adopts an existing unversioned theme once and protects account isolation', async () => {
    saveCustomTheme({ version: 1, light: { accent: '#123456' }, dark: {} });
    store.getState().reload(null);
    stop = startCustomThemeSync(api, 'account-a');
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenLastCalledWith('/api/v1/auth/theme', expect.objectContaining({
      method: 'PUT',
      json: cloud(new Date(0).toISOString(), { accent: '#123456' }),
    }));

    stop();
    request.mockClear();
    stop = startCustomThemeSync(api, 'account-b');
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().theme).toEqual(emptyCustomTheme());
    expect(request).toHaveBeenCalledTimes(1);
    stop();
    store.getState().selectScope('account-a');
    expect(store.getState().theme.light.accent).toBe('#123456');
  });

  it('ignores a stale revision from another tab', () => {
    store.getState().selectScope('account-a');
    store.getState().setColor('light', 'accent', '#123456');
    const key = `${customThemeStorageKey}:account:account-a`;
    localStorage.setItem(key, JSON.stringify({
      theme: emptyCustomTheme(),
      updatedAt: Date.parse(then),
    }));
    store.getState().reload(key);
    expect(store.getState().theme.light.accent).toBe('#123456');
    expect(store.getState().updatedAt).toBe(Date.parse(now));
  });
});
