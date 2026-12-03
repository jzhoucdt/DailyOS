import { isDemoMode } from '../demo/demoMode';
import { checkLatestReleaseFromHosts, type LatestRelease, type ReleaseCheckOptions } from './releaseCheck';
import { classifyVersions, fetchServerInfo, normalizeVersion, type VersionRequest, type VersionState } from './versionStatus';

export interface VersionCheckResult {
  state: VersionState;
  client: string;
  server: string | null;
  /** True when the server answered HTTP 200 JSON without a version (a pre-0.1.10 server). */
  legacy: boolean;
  latest: LatestRelease | null;
  /** True when neither GitHub nor Gitee could be reached (and no fresh cache existed). */
  offline: boolean;
}

export interface VersionCheckInput extends ReleaseCheckOptions {
  client: string;
  request: VersionRequest;
  /** Skip GitHub/Gitee entirely (editions that ship their own updater): only client vs server is compared. */
  serverOnly?: boolean;
}

/** Never throws. Server version and latest release are fetched in parallel, then classified server-first. */
export async function runVersionCheck({ client, request, serverOnly = false, ...release }: VersionCheckInput): Promise<VersionCheckResult> {
  if (isDemoMode()) return { state: 'up-to-date', client, server: client, legacy: false, latest: null, offline: false };
  const [info, checked] = await Promise.all([
    fetchServerInfo(request),
    serverOnly ? Promise.resolve({ release: null, fromCache: false }) : checkLatestReleaseFromHosts(release),
  ]);
  const latest = checked.release;
  return {
    state: classifyVersions({ client, server: info.version, latest: latest?.version, legacy: info.legacy }),
    client: normalizeVersion(client) ?? client,
    server: info.version,
    legacy: info.legacy,
    latest,
    offline: latest === null && !serverOnly,
  };
}
