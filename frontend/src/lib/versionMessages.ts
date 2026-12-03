import { t } from '../i18n';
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
  if (result.server) return t('version.server', { version: result.server });
  return result.legacy ? t('version.legacy', { version: LEGACY_SERVER_BELOW }) : null;
}

/** Pure: maps a check result to the copy shown in the banner and in Settings -> About. null = nothing to say. */
export function describeVersion(result: VersionCheckResult | null): VersionNotice | null {
  if (!result) return null;
  const { state, server, latest, legacy } = result;
  if (state === 'server-upgrade' && latest && (server || legacy)) {
    const host = server ? t('version.currentServer', { version: server }) : t('version.olderServer');
    return {
      state, id: hintId(state, latest.version), tone: 'warn', copyCommand: UPGRADE_COMMAND,
      message: t('version.serverUpgrade', { version: latest.version, host, command: UPGRADE_COMMAND }),
      linkLabel: t('version.changeLog'), linkUrl: releaseLink(latest, null),
    };
  }
  if (state === 'client-upgrade' && server) {
    return {
      state, id: hintId(state, server), tone: 'info', copyCommand: null,
      message: t('version.clientUpgrade', { version: server }),
      linkLabel: t('version.download'), linkUrl: releaseLink(latest, server),
    };
  }
  if (state === 'client-ahead' && (server || legacy)) {
    return {
      state, id: hintId(state, server ?? 'legacy'), tone: 'info', copyCommand: null,
      message: t('version.clientAhead'),
      linkLabel: null, linkUrl: null,
    };
  }
  return null;
}
