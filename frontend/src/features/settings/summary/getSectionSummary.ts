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
  pomodoroMin: number;
  homeLabel: string;
  pinnedCount: number;
  reminderStyle?: 'card' | 'toast';
  webPermission?: NotificationPermission | 'unsupported';
  keepAlive?: KeepAliveSnapshot;
  appVersion: string;
  updateVersion?: string | null;
}

export const THEME_LABELS = { system: '跟随系统', light: '浅色', dark: '深色' } as const;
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
  if (data.status === 'error') return { text: '读取失败', tone: 'danger' };
  if (data.status === 'loading') return { text: '读取中…' };
  return { text: format(data.count) };
}

function remindersSummary(ctx: SummaryContext): SectionSummary {
  if (ctx.env.isAndroid) {
    const progress = keepAliveProgress(ctx.keepAlive);
    if (!progress.known) return { text: '任务通知与后台保活' };
    return { text: `已授权 ${progress.granted}/${progress.total}`, tone: progress.granted < progress.total ? 'warn' : 'normal' };
  }
  if (ctx.env.isDesktop) return { text: ctx.reminderStyle === 'toast' ? '系统通知提醒' : '桌面卡片提醒' };
  if (ctx.webPermission === 'granted') return { text: '通知已开启' };
  if (ctx.webPermission === 'denied') return { text: '通知已被浏览器禁用', tone: 'warn' };
  return { text: '通知未开启' };
}

/** Pure: reads already-held state only and never triggers a request. */
export function getSectionSummary(id: SectionId, ctx: SummaryContext): SectionSummary {
  switch (id) {
    case 'profile': return { text: ctx.profileName?.trim() || '未设置昵称' };
    case 'sessions': return countSummary(ctx.sessions, (count) => `${count} 台设备`);
    case 'tokens': return countSummary(ctx.tokens, (count) => `${count} 个令牌`);
    case 'appearance': return { text: `${THEME_LABELS[ctx.theme]} · 专注 ${ctx.pomodoroMin} 分钟` };
    case 'navigation': return { text: `${ctx.homeLabel} · 固定 ${ctx.pinnedCount} 项` };
    case 'reminders': return remindersSummary(ctx);
    case 'local': return { text: '桌面小组件与开机启动' };
    case 'about':
      return ctx.updateVersion
        ? { text: `v${ctx.appVersion} · 发现新版本 v${ctx.updateVersion}`, tone: 'warn' }
        : { text: `v${ctx.appVersion}` };
    default: return { text: '' };
  }
}

export function getSummaries(ids: readonly SectionId[], ctx: SummaryContext): Partial<Record<SectionId, SectionSummary>> {
  const result: Partial<Record<SectionId, SectionSummary>> = {};
  for (const id of ids) result[id] = getSectionSummary(id, ctx);
  return result;
}
