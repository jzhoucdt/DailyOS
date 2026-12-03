// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type DemoWindow = typeof globalThis & { __DAILYOS_DEMO_DEFAULT_LOCALE__?: string };

async function bootEntry(entryLocale: 'en-US' | 'zh-CN' | undefined, path = entryLocale === 'zh-CN' ? '/zh/' : '/') {
  vi.resetModules();
  window.history.replaceState(null, '', path);
  if (entryLocale) (globalThis as DemoWindow).__DAILYOS_DEMO_DEFAULT_LOCALE__ = entryLocale;
  else delete (globalThis as DemoWindow).__DAILYOS_DEMO_DEFAULT_LOCALE__;
  return import('./index');
}

describe('demo entry language', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    delete (globalThis as DemoWindow).__DAILYOS_DEMO_DEFAULT_LOCALE__;
    window.history.replaceState(null, '', '/');
    localStorage.clear();
    sessionStorage.clear();
  });

  it('boots / in English even with a Chinese browser and a stale cross-entry cache', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-CN');
    localStorage.setItem('dailyos-demo:dailyos.language', 'zh-CN');
    localStorage.setItem('dailyos.language', 'zh-CN');
    const { getLocale, useI18nStore } = await bootEntry('en-US');
    expect(getLocale()).toBe('en-US');
    expect(useI18nStore.getState()).toMatchObject({ preference: 'en-US', updatedAt: null });
  });

  it('boots /zh/ in Chinese even with an English browser and a stale cross-entry cache', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    localStorage.setItem('dailyos-demo:dailyos.language', 'en-US');
    const { getLocale } = await bootEntry('zh-CN');
    expect(getLocale()).toBe('zh-CN');
  });

  it('falls back to the path when the entry script is missing (dev server)', async () => {
    expect((await bootEntry(undefined, '/zh/')).getLocale()).toBe('zh-CN');
    expect((await bootEntry(undefined, '/')).getLocale()).toBe('en-US');
  });

  it('keeps an explicit switch for the rest of the session on that entry only', async () => {
    const en = await bootEntry('en-US');
    en.useI18nStore.getState().setLanguage('zh-CN');
    expect(en.getLocale()).toBe('zh-CN');
    expect(JSON.parse(sessionStorage.getItem('dailyos.demo.langOverride:en-US')!)).toMatchObject({ preference: 'zh-CN' });
    expect(localStorage.getItem('dailyos-demo:dailyos.language')).toBeNull();

    // Reloading / (or opening the same-tab mobile preview iframe) keeps the override.
    const reloaded = await bootEntry('en-US', '/?demoFrame=mobile');
    expect(reloaded.getLocale()).toBe('zh-CN');
    expect(reloaded.useI18nStore.getState().updatedAt).not.toBeNull();

    // /zh/ is unaffected by the override made on /, and vice versa.
    const zh = await bootEntry('zh-CN');
    expect(zh.getLocale()).toBe('zh-CN');
    zh.useI18nStore.getState().setLanguage('en-US');
    expect((await bootEntry('zh-CN')).getLocale()).toBe('en-US');
    expect((await bootEntry('en-US')).getLocale()).toBe('zh-CN');

    sessionStorage.clear();
    expect((await bootEntry('en-US')).getLocale()).toBe('en-US');
  });

  it('ignores the shared demo account language so the entry language wins', async () => {
    const { getLocale, useI18nStore } = await bootEntry('en-US');
    useI18nStore.getState().selectScope('demo');
    useI18nStore.getState().acceptCloudLanguage('demo', { preference: 'zh-CN', updatedAt: Date.now() });
    expect(getLocale()).toBe('en-US');
    expect(useI18nStore.getState().scope).toBe('demo');
  });
});
