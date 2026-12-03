// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../lib/apiClient';
import { useI18nStore } from './index';
import { startLanguageSync } from './languageSync';

const endpoint = '/api/v1/preferences';
let stop: (() => void) | undefined;

beforeEach(() => {
  localStorage.clear();
  useI18nStore.setState({ preference: 'system', locale: 'en-US', updatedAt: null, scope: null, editCount: 0 });
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-03T12:00:00Z'));
});

afterEach(() => {
  stop?.();
  stop = undefined;
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('language preference sync', () => {
  it('pulls the account language and persists a new local selection', async () => {
    const request = vi.fn<Pick<ApiClient, 'request'>['request']>()
      .mockResolvedValue({ prefs_json: { language: 'zh-CN', language_updated_at: '2026-12-03T10:00:00Z' } });
    stop = startLanguageSync({ request: request as ApiClient['request'] }, 'account-a');
    await vi.advanceTimersByTimeAsync(0);
    expect(useI18nStore.getState().preference).toBe('zh-CN');

    useI18nStore.getState().setLanguage('en-US');
    await vi.advanceTimersByTimeAsync(400);
    expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
      method: 'PATCH', json: { prefs_json: { language: 'en-US', language_updated_at: '2026-12-03T12:00:00.000Z' } },
    }));
    expect(useI18nStore.getState().preference).toBe('en-US');
  });

  it('preserves an offline sign-in selection and uploads it after reconnecting', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const request = vi.fn<Pick<ApiClient, 'request'>['request']>().mockResolvedValue({ prefs_json: {} });
    useI18nStore.getState().setLanguage('zh-CN');
    stop = startLanguageSync({ request: request as ApiClient['request'] }, 'account-b');
    expect(request).not.toHaveBeenCalled();
    expect(useI18nStore.getState().preference).toBe('zh-CN');

    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
      method: 'PATCH', json: { prefs_json: { language: 'zh-CN', language_updated_at: '2026-12-03T12:00:00.000Z' } },
    }));
  });
});
