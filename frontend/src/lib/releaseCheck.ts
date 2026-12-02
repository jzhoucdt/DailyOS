import { normalizeVersion } from './versionStatus';

export type ReleaseSource = 'github' | 'gitee';

export interface LatestRelease {
  version: string;
  url: string;
  notes: string;
  source: ReleaseSource;
}

export interface ReleaseCheckResult {
  /** null when both sources were unreachable. */
  release: LatestRelease | null;
  fromCache: boolean;
}

export interface ReleaseCheckOptions {
  /** Manual "check for updates": bypass the 24h cache. */
  force?: boolean;
  fetcher?: typeof globalThis.fetch;
  now?: () => number;
  timeoutMs?: number;
}

export const RELEASE_CACHE_KEY = 'dailyos-latest-release-cache';
export const RELEASE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const GITHUB_LATEST_API = 'https://api.github.com/repos/jzhoucdt/DailyOS/releases/latest';
export const GITEE_LATEST_API = 'https://gitee.com/api/v5/repos/jzhoucdt/DailyOS/releases/latest';
export const GITHUB_RELEASES_PAGE = 'https://github.com/jzhoucdt/DailyOS/releases';
export const GITEE_RELEASES_PAGE = 'https://gitee.com/jzhoucdt/DailyOS/releases';

const DEFAULT_TIMEOUT_MS = 6000;

interface CacheEntry {
  release: LatestRelease;
  checkedAt: number;
}

function readCache(now: number): LatestRelease | null {
  try {
    const raw = globalThis.localStorage?.getItem(RELEASE_CACHE_KEY);
    if (!raw) return null;
    const entry = JSON.parse(raw) as Partial<CacheEntry> | null;
    const release = entry?.release;
    if (!release || typeof entry?.checkedAt !== 'number' || !normalizeVersion(release.version)) return null;
    if (now - entry.checkedAt < 0 || now - entry.checkedAt >= RELEASE_CACHE_TTL_MS) return null;
    return release;
  } catch { return null; }
}

function writeCache(release: LatestRelease, now: number): void {
  try { globalThis.localStorage?.setItem(RELEASE_CACHE_KEY, JSON.stringify({ release, checkedAt: now } satisfies CacheEntry)); } catch { /* cache is optional */ }
}

function parseRelease(body: unknown, source: ReleaseSource): LatestRelease | null {
  if (!body || typeof body !== 'object') return null;
  const data = body as Record<string, unknown>;
  const tag = typeof data.tag_name === 'string' ? data.tag_name : '';
  const version = normalizeVersion(tag);
  if (!version) return null;
  const notes = typeof data.body === 'string' ? data.body : '';
  const htmlUrl = typeof data.html_url === 'string' && /^https:\/\//.test(data.html_url) ? data.html_url : '';
  const url = source === 'github'
    ? htmlUrl || `${GITHUB_RELEASES_PAGE}/tag/${encodeURIComponent(tag)}`
    : `${GITEE_RELEASES_PAGE}/tag/${encodeURIComponent(tag)}`;
  return { version, url, notes, source };
}

async function fetchFrom(api: string, source: ReleaseSource, fetcher: typeof globalThis.fetch, timeoutMs: number): Promise<LatestRelease | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(api, { signal: controller.signal, cache: 'no-store', headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    return parseRelease(await response.json(), source);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GitHub first, Gitee as fallback. Fresh (<24h) cache short-circuits the network unless `force` is set.
 * Never throws; failures are not cached, so the next session retries.
 */
export async function checkLatestReleaseFromHosts(options: ReleaseCheckOptions = {}): Promise<ReleaseCheckResult> {
  const now = (options.now ?? Date.now)();
  if (!options.force) {
    const cached = readCache(now);
    if (cached) return { release: cached, fromCache: true };
  }
  const fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const release = await fetchFrom(GITHUB_LATEST_API, 'github', fetcher, timeoutMs)
    ?? await fetchFrom(GITEE_LATEST_API, 'gitee', fetcher, timeoutMs);
  if (release) writeCache(release, now);
  return { release, fromCache: false };
}
