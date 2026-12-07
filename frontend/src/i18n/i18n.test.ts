// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enUS } from './en-US';
import { formatMonthYear, formatRelativeDate, formatWeekday, getIntlLocale, getLocale, initializeI18n, resolveLocale, t, useI18n, useI18nStore } from './index';
import { zhCN } from './zh-CN';

let stop: () => void;

beforeEach(() => {
  localStorage.clear();
  useI18nStore.setState({ preference: 'system', locale: resolveLocale('system'), updatedAt: null, scope: null, editCount: 0 });
  stop = initializeI18n();
});

afterEach(() => {
  cleanup();
  stop();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('DailyOS translations', () => {
  it('follows the browser language in system mode', () => {
    const browserLanguage = vi.spyOn(navigator, 'language', 'get').mockReturnValue('ZH-hant-TW');
    fireEvent(window, new Event('languagechange'));
    expect(getLocale()).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    browserLanguage.mockReturnValue('fr-FR');
    fireEvent(window, new Event('languagechange'));
    expect(getLocale()).toBe('en-US');
    expect(document.documentElement.lang).toBe('en');
    expect(resolveLocale('system', undefined)).toBe('en-US');
  });

  it('switches the reactive locale, document language, title and persisted preference immediately', () => {
    const { result } = renderHook(useI18n);
    act(() => result.current.setLanguage('zh-CN'));
    expect(result.current).toMatchObject({ preference: 'zh-CN', locale: 'zh-CN', isZh: true, isEn: false, intlLocale: 'zh-CN' });
    expect(getIntlLocale()).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(document.title).toBe('日序 · DailyOS');
    expect(localStorage.getItem('dailyos.language')).toBe('zh-CN');

    act(() => result.current.setLanguage('en-US'));
    expect(result.current).toMatchObject({ preference: 'en-US', locale: 'en-US', isZh: false, isEn: true, intlLocale: 'en-US' });
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe('DailyOS');
    expect(localStorage.getItem('dailyos.language')).toBe('en-US');

    act(() => result.current.setLanguage('system'));
    expect(localStorage.getItem('dailyos.language')).toBe('system');
  });

  it('interpolates names and numbers and formats calendar text for the selected language', () => {
    const date = new Date(2026, 11, 7);
    useI18nStore.getState().setLanguage('en-US');
    expect(t('app.greeting.early', { name: 'Avery' })).toBe('Good morning, Avery');
    expect(t('app.sync.pending', { count: 0 })).toBe('Pending sync · 0');
    expect(formatWeekday(date)).toBe('Mon');
    expect(formatMonthYear(date)).toBe('December 2026');
    expect(formatRelativeDate(1, 'day')).toBe('tomorrow');

    useI18nStore.getState().setLanguage('zh-CN');
    expect(t('app.greeting.early', { name: '小安' })).toBe('早安，小安');
    expect(t('app.sync.pending', { count: 12 })).toBe('待同步 · 12');
    expect(formatWeekday(date)).toBe('周一');
    expect(formatMonthYear(date)).toBe('2026年12月');
    expect(formatRelativeDate(1, 'day')).toBe('明天');
  });

  it('has exactly the same keys and interpolation names in both dictionaries', () => {
    expect(Object.keys(enUS).sort()).toEqual(Object.keys(zhCN).sort());
    const names = (message: string) => [...new Set(message.match(/\{\w+\}/g) ?? [])].sort();
    for (const key of Object.keys(zhCN) as (keyof typeof zhCN)[]) {
      expect(names(enUS[key]), key).toEqual(names(zhCN[key]));
    }
  });

  it('interpolates the configured single sign-on provider name in both languages', () => {
    useI18nStore.getState().setLanguage('en-US');
    expect(t('auth.oidcSignIn', { display_name: 'Team Login' })).toBe('Sign in with Team Login');
    useI18nStore.getState().setLanguage('zh-CN');
    expect(t('auth.oidcSignIn', { display_name: 'Team Login' })).toBe('使用 Team Login 登录');
  });
});
