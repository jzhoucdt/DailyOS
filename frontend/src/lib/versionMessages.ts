import { compareSemver } from './appUpdater';
import { GITEE_RELEASES_PAGE, GITHUB_RELEASES_PAGE, type LatestRelease } from './releaseCheck';
import type { VersionCheckResult } from './versionCheck';
import { hintId, LEGACY_SERVER_BELOW, UPGRADE_COMMAND, type VersionState } from './versionStatus';

export interface VersionNotice {
  state: VersionState;
  /** Per-version dismissal id (see dismissHint). */
  id: string;
  tone: 'warn' | 'info';
  message: string;
  /** Show the one-click copy button for the server upgrade command. */
  copyCommand: string | null;
  linkLabel: string | null;
  linkUrl: string | null;
}

/**
 * The release's own link is only trusted when it is not older than `minVersion` (e.g. the server version the
 * message mentions); otherwise fall back to that provider's Releases index page.
 */
function releaseLink(latest: LatestRelease | null, minVersion: string | null): string {
  if (latest && (!minVersion || compareSemver(latest.version, minVersion) >= 0)) return latest.url;
  return latest?.source === 'gitee' ? GITEE_RELEASES_PAGE : GITHUB_RELEASES_PAGE;
}

/** Short server-version label for Settings -> About; null when the server status is unknown. */
export function describeServer(result: VersionCheckResult | null): string | null {
  if (!result) return null;
  if (result.server) return `服务端 v${result.server}`;
  return result.legacy ? `服务端 旧版本 (< ${LEGACY_SERVER_BELOW})` : null;
}

/** Pure: maps a check result to the copy shown in the banner and in Settings -> About. null = nothing to say. */
export function describeVersion(result: VersionCheckResult | null): VersionNotice | null {
  if (!result) return null;
  const { state, server, latest, legacy } = result;
  if (state === 'server-upgrade' && latest && (server || legacy)) {
    const host = server ? `当前服务端 v${server}` : '当前服务端版本较旧';
    return {
      state, id: hintId(state, latest.version), tone: 'warn', copyCommand: UPGRADE_COMMAND,
      message: `发现新版本 v${latest.version}（${host}），请先升级服务端（${UPGRADE_COMMAND}），再更新桌面/手机客户端`,
      linkLabel: '查看更新日志', linkUrl: releaseLink(latest, null),
    };
  }
  if (state === 'client-upgrade' && server) {
    return {
      state, id: hintId(state, server), tone: 'info', copyCommand: null,
      message: `服务端已升级至 v${server}，点击前往下载最新客户端`,
      linkLabel: '前往下载', linkUrl: releaseLink(latest, server),
    };
  }
  if (state === 'client-ahead' && (server || legacy)) {
    return {
      state, id: hintId(state, server ?? 'legacy'), tone: 'info', copyCommand: null,
      message: '当前客户端版本高于服务端，建议尽快升级服务端以启用全部新功能',
      linkLabel: null, linkUrl: null,
    };
  }
  return null;
}
