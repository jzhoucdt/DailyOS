import { t } from '../i18n';
import { isDemoMode } from '../demo/demoMode';
import { isAndroidCapacitor } from '../native/androidBridge';
import { isTauri, openTrustedReleaseUrl } from '../native/tauriBridge';

export const APP_VERSION = '0.2.8';

export type UpdatePlatform = 'windows' | 'android';

export interface ReleaseInfo {
  platform: string;
  version: string;
  notes: string;
  published_at: string;
  download_url: string;
  sha256?: string;
  force?: boolean;
}

const dismissedKey = 'dailyos-update-dismissed';

// Keep in sync with validate_trusted_release_url in the desktop shell.
const trustedReleasePaths: ReadonlyMap<string, readonly string[]> = new Map([
  ['github.com', ['/jzhoucdt/dailyos/releases']],
  ['objects.githubusercontent.com', []],
  ['release-assets.githubusercontent.com', []],
]);

function parseTrustedReleaseUrl(value: string): URL | null {
  const authority = /^https:\/\/([^/?#]+)/i.exec(value)?.[1]?.toLowerCase();
  if (!authority || /[\s\x00-\x1f\x7f\\#]/.test(value)) return null;

  try {
    const url = new URL(value);
    if (authority !== url.hostname && authority !== `${url.hostname}:443`) return null;
    if (url.port || url.hash || (url.hostname === 'github.com' && url.search) || /%(?:2f|5c)/i.test(url.pathname)) return null;

    const gitHost = url.hostname === 'github.com';
    const path = gitHost ? url.pathname.toLowerCase() : url.pathname;
    const allowedPaths = trustedReleasePaths.get(url.hostname);
    const allowed = allowedPaths !== undefined && (allowedPaths.length === 0
      ? path.startsWith('/')
      : allowedPaths.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)));
    return allowed ? url : null;
  } catch {
    return null;
  }
}

/** 'windows' inside the Tauri desktop shell, 'android' inside Capacitor, null in a plain browser. */
export function detectUpdatePlatform(): UpdatePlatform | null {
  try {
    if (isAndroidCapacitor()) return 'android';
    if (isTauri()) return 'windows';
  } catch { /* fall through to plain web */ }
  return null;
}

/** Returns <0 when a<b, 0 when equal, >0 when a>b. Ignores a leading "v" and any pre-release/build suffix. */
export function compareSemver(a: string, b: string): number {
  const parse = (value: string) => value.trim().replace(/^v/i, '').split(/[-+]/)[0]!.split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < Math.max(left.length, right.length, 3); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

function parseReleaseInfo(value: unknown, platform: UpdatePlatform): ReleaseInfo | null {
  if (!value || typeof value !== 'object') return null;
  const release = value as Record<string, unknown>;
  const version = typeof release.version_name === 'string' && release.version_name
    ? release.version_name
    : release.version;
  if (typeof version !== 'string' || !version || typeof release.download_url !== 'string') return null;

  const notes = typeof release.changelog === 'string' ? release.changelog : release.notes;
  const publishedAt = typeof release.created_at === 'string' ? release.created_at : release.published_at;
  const force = typeof release.is_mandatory === 'boolean' ? release.is_mandatory : release.force;
  return {
    platform: typeof release.platform === 'string' ? release.platform : platform,
    version,
    notes: typeof notes === 'string' ? notes : '',
    published_at: typeof publishedAt === 'string' ? publishedAt : '',
    download_url: release.download_url,
    ...(typeof release.sha256 === 'string' ? { sha256: release.sha256 } : {}),
    ...(typeof force === 'boolean' ? { force } : {}),
  };
}

/** Never throws: network errors, 404s and malformed bodies all resolve to null. */
export async function checkLatestRelease(apiBaseUrl: string, platform: UpdatePlatform): Promise<ReleaseInfo | null> {
  if (isDemoMode()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const base = apiBaseUrl.replace(/\/+$/, '');
    const response = await fetch(`${base}/api/v1/releases/latest?platform=${encodeURIComponent(platform)}`, {
      signal: controller.signal, cache: 'no-store', headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return parseReleaseInfo(body, platform);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function isUpdateDismissed(version: string): boolean {
  try { return globalThis.localStorage?.getItem(dismissedKey) === version; } catch { return false; }
}

export function dismissUpdate(version: string): void {
  try { globalThis.localStorage?.setItem(dismissedKey, version); } catch { /* shown again next session */ }
}

/** Opens a trusted release page or asset in the user's browser. */
export async function openDownloadUrl(url: string): Promise<boolean> {
  const target = parseTrustedReleaseUrl(url);
  if (!target) return false;

  try {
    if (isTauri()) {
      await openTrustedReleaseUrl(target.href);
    } else {
      if (typeof globalThis.open !== 'function') return false;
      globalThis.open(target.href, '_blank', 'noopener,noreferrer');
    }
    return true;
  } catch {
    return false;
  }
}

export async function openUpdateDownload(release: ReleaseInfo): Promise<{ ok: boolean; message: string }> {
  const ok = await openDownloadUrl(release.download_url);
  return { ok, message: t(ok ? 'settings.updater.linkOpened' : 'settings.updater.linkFailed') };
}

export async function downloadAndInstallUpdate(release: ReleaseInfo): Promise<{ ok: boolean; message: string }> {
  const ok = await openDownloadUrl(release.download_url);
  return { ok, message: t(ok ? 'settings.updater.linkOpened' : 'settings.updater.linkFailed') };
}
