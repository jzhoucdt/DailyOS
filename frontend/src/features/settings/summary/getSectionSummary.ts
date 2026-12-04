import { t, type LanguagePreference, type ResolvedLocale } from '../../../i18n';
import { languageLabelKeys } from '../languageLabels';
import type { SectionId, SettingsEnv } from '../sections';
import type { LoadStatus } from '../security/useSecurityData';

export type SummaryTone = 'normal' | 'warn' | 'danger';

export interface SectionSummary {
  text: string;
  tone?: SummaryTone;
}

export interface KeepAliveSnapshot {
  notificationGranted?: boolean;
  batteryIgnored?: boolean;
  exactAlarmGranted?: boolean;
}

export interface SummaryContext {
  env: SettingsEnv;
  profileName?: string;
  sessions: { status: LoadStatus; count: number };
  tokens: { status: LoadStatus; count: number };
  theme: 'system' | 'light' | 'dark';
  language: LanguagePreference;
  locale: ResolvedLocale;
  pomodoroMin: number;
  homeLabel: string;
  pinnedCount: number;
  reminderStyle?: 'card' | 'toast';
  webPermission?: NotificationPermission | 'unsupported';
  keepAlive?: KeepAliveSnapshot;
  appVersion: string;
  updateVersion?: string | null;
}

const themeLabelKeys = {
  system: 'settings.appearance.themeSystem', light: 'settings.appearance.themeLight', dark: 'settings.appearance.themeDark',
} as const;
/** Auto-start has no readable status, so only the three observable keep-alive items are counted. */
export const KEEP_ALIVE_TOTAL = 3;

export function countActiveTokens(tokens: readonly { revoked_at?: string | null }[]): number {
  return tokens.filter((token) => !token.revoked_at).length;
}

export function keepAliveProgress(status: KeepAliveSnapshot | undefined) {
  const values = [status?.notificationGranted, status?.batteryIgnored, status?.exactAlarmGranted];
  return {
    granted: values.filter((value) => value === true).length,
    total: KEEP_ALIVE_TOTAL,
    known: values.some((value) => value !== undefined),
  };
}

function countSummary(data: { status: LoadStatus; count: number }, format: (count: number) => string): SectionSummary {
  if (data.status === 'error') return { text: t('settings.summary.loadError'), tone: 'danger' };
  if (data.status === 'loading') return { text: t('settings.summary.loading') };
  return { text: format(data.count) };
}

function remindersSummary(ctx: SummaryContext): SectionSummary {
  if (ctx.env.isAndroid) {
    const progress = keepAliveProgress(ctx.keepAlive);
    if (!progress.known) return { text: t('settings.summary.background') };
    const { granted, total } = progress;
    return { text: t('settings.summary.granted', { granted, total }), tone: granted < total ? 'warn' : 'normal' };
  }
  if (ctx.env.isDesktop) return { text: ctx.reminderStyle === 'toast' ? t('settings.summary.systemReminders') : t('settings.summary.desktopReminders') };
  if (ctx.webPermission === 'granted') return { text: t('settings.summary.webGranted') };
  if (ctx.webPermission === 'denied') return { text: t('settings.summary.webDenied'), tone: 'warn' };
  return { text: t('settings.summary.webDefault') };
}

/** Pure: reads already-held state only and never triggers a request. */
export function getSectionSummary(id: SectionId, ctx: SummaryContext): SectionSummary {
  switch (id) {
    case 'profile': return { text: ctx.profileName?.trim() || t('settings.summary.noName') };
    case 'sessions': return countSummary(ctx.sessions, (count) => count === 1 ? t('settings.summary.oneDevice', { count }) : t('settings.summary.devices', { count }));
    case 'tokens': return countSummary(ctx.tokens, (count) => count === 1 ? t('settings.summary.oneToken', { count }) : t('settings.summary.tokens', { count }));
    case 'admin': return { text: t('settings.summary.admin') };
    case 'appearance': {
      const nativeLabel = t(languageLabelKeys[ctx.locale]);
      const language = ctx.language === 'system'
        ? t('settings.summary.systemLanguage', { system: t(languageLabelKeys.system), language: nativeLabel })
        : t(languageLabelKeys[ctx.language]);
      return { text: t('settings.summary.appearance', { language, theme: t(themeLabelKeys[ctx.theme]), count: ctx.pomodoroMin }) };
    }
    case 'navigation': return { text: t('settings.summary.navigation', { home: ctx.homeLabel, count: ctx.pinnedCount }) };
    case 'reminders': return remindersSummary(ctx);
    case 'local': return { text: t('settings.summary.desktop') };
    case 'about':
      return ctx.updateVersion
        ? { text: t('settings.summary.updateFound', { version: ctx.appVersion, update: ctx.updateVersion }), tone: 'warn' }
        : { text: `v${ctx.appVersion}` };
    default: return { text: '' };
  }
}

export function getSummaries(ids: readonly SectionId[], ctx: SummaryContext): Partial<Record<SectionId, SectionSummary>> {
  const result: Partial<Record<SectionId, SectionSummary>> = {};
  for (const id of ids) result[id] = getSectionSummary(id, ctx);
  return result;
}
