import { useI18nStore } from '../../../i18n';
import { beforeEach, describe, expect, it } from 'vitest';
import { countActiveTokens, getSectionSummary, getSummaries, keepAliveProgress, type SummaryContext } from './getSectionSummary';

const base: SummaryContext = {
  env: { isDesktop: false, isAndroid: false, notifySupported: true },
  profileName: '测试用户',
  sessions: { status: 'ready', count: 3 },
  tokens: { status: 'ready', count: 2 },
  theme: 'dark',
  language: 'system',
  locale: 'zh-CN',
  pomodoroMin: 25,
  homeLabel: '日历',
  pinnedCount: 4,
  webPermission: 'default',
  appVersion: '0.1.6',
};
const ctx = (patch: Partial<SummaryContext>): SummaryContext => ({ ...base, ...patch });

describe('getSectionSummary (T2)', () => {
  beforeEach(() => useI18nStore.getState().setLanguage('zh-CN'));
  it('shows the device and token counts', () => {
    expect(getSectionSummary('sessions', base)).toEqual({ text: '3 台设备' });
    expect(getSectionSummary('tokens', base)).toEqual({ text: '2 个令牌' });
  });

  it('shows a weak danger hint when the read failed', () => {
    expect(getSectionSummary('sessions', ctx({ sessions: { status: 'error', count: 0 } }))).toEqual({ text: '读取失败', tone: 'danger' });
    expect(getSectionSummary('tokens', ctx({ tokens: { status: 'error', count: 0 } }))).toEqual({ text: '读取失败', tone: 'danger' });
  });

  it('shows a neutral hint while loading', () => {
    expect(getSectionSummary('sessions', ctx({ sessions: { status: 'loading', count: 0 } }))).toEqual({ text: '读取中…' });
  });

  it('counts only tokens that are not revoked', () => {
    expect(countActiveTokens([{ revoked_at: null }, { revoked_at: '2026-01-01' }, {}])).toBe(2);
  });

  it('reports Android keep-alive progress and warns when something is missing', () => {
    const env = { isDesktop: false, isAndroid: true, notifySupported: true };
    expect(getSectionSummary('reminders', ctx({ env, keepAlive: { notificationGranted: true, batteryIgnored: false, exactAlarmGranted: true } })))
      .toEqual({ text: '已授权 2/3', tone: 'warn' });
    expect(getSectionSummary('reminders', ctx({ env, keepAlive: { notificationGranted: true, batteryIgnored: true, exactAlarmGranted: true } })))
      .toEqual({ text: '已授权 3/3', tone: 'normal' });
  });

  it('does not warn while the keep-alive status is still unknown', () => {
    const env = { isDesktop: false, isAndroid: true, notifySupported: true };
    expect(keepAliveProgress({}).known).toBe(false);
    expect(getSectionSummary('reminders', ctx({ env, keepAlive: {} })).tone).toBeUndefined();
  });

  it('describes the desktop reminder style', () => {
    const env = { isDesktop: true, isAndroid: false, notifySupported: false };
    expect(getSectionSummary('reminders', ctx({ env, reminderStyle: 'toast' })).text).toBe('系统通知提醒');
    expect(getSectionSummary('reminders', ctx({ env })).text).toBe('桌面卡片提醒');
  });

  it('describes the web notification state', () => {
    expect(getSectionSummary('reminders', ctx({ webPermission: 'granted' })).text).toBe('通知已开启');
    expect(getSectionSummary('reminders', ctx({ webPermission: 'denied' }))).toEqual({ text: '通知已被浏览器禁用', tone: 'warn' });
    expect(getSectionSummary('reminders', ctx({ webPermission: 'default' })).text).toBe('通知未开启');
  });

  it('summarises appearance, navigation and profile', () => {
    expect(getSectionSummary('appearance', base).text).toBe('跟随系统（简体中文） · 深色 · 专注 25 分钟');
    expect(getSectionSummary('navigation', base).text).toBe('日历 · 固定 4 项');
    expect(getSectionSummary('profile', base).text).toBe('测试用户');
    expect(getSectionSummary('profile', ctx({ profileName: '  ' })).text).toBe('未设置昵称');
  });

  it('summarises local features per platform without needing bridge state', () => {
    expect(getSectionSummary('local', ctx({ env: { isDesktop: true, isAndroid: false, notifySupported: false } })).text).toBe('桌面小组件与开机启动');
    expect(getSectionSummary('local', ctx({ env: { isDesktop: false, isAndroid: true, notifySupported: true } })).text).toBe('桌面小组件与开机启动');
  });

  it('warns about a new version only once an update was found', () => {
    expect(getSectionSummary('about', base)).toEqual({ text: 'v0.1.6' });
    expect(getSectionSummary('about', ctx({ updateVersion: '0.2.0' }))).toEqual({ text: 'v0.1.6 · 发现新版本 v0.2.0', tone: 'warn' });
  });

  it('builds one summary per requested id', () => {
    expect(Object.keys(getSummaries(['profile', 'about'], base))).toEqual(['profile', 'about']);
  });
});
