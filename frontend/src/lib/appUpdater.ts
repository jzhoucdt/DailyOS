import { t } from '../i18n';
import { isDemoMode } from '../demo/demoMode';
import { isAndroidCapacitor } from '../native/androidBridge';
import { downloadAndRunInstaller, isTauri } from '../native/tauriBridge';

export const APP_VERSION = '0.1.14';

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

/** Opens the download link; only http(s) URLs are allowed. */
export function openDownloadUrl(url: string): void {
  try {
    const target = new URL(url, globalThis.location?.origin);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return;
    globalThis.open?.(target.href, '_blank', 'noopener,noreferrer');
  } catch { /* invalid URL: ignore */ }
}

/**
 * Windows (Tauri): ask the native shell to download and launch the installer; falls back to a plain browser download
 * when the command is unavailable or fails. Android / Web: open the direct download link.
 */
export async function downloadAndInstallUpdate(release: ReleaseInfo): Promise<{ ok: boolean; message?: string }> {
  let desktop = false;
  try { desktop = isTauri(); } catch { /* treat as web */ }
  if (desktop) {
    try {
      const filename = new URL(release.download_url).pathname.split('/').pop() || 'DailyOS-setup.exe';
      const installedPath = await downloadAndRunInstaller(release.download_url, filename);
      if (installedPath) return { ok: true, message: t('settings.updater.installerStarted') };
    } catch { /* command missing or failed: fall back to the browser download below */ }
  }
  try {
    openDownloadUrl(release.download_url);
    return { ok: true, message: t('settings.updater.linkOpened') };
  } catch {
    return { ok: false, message: t('settings.updater.linkFailed') };
  }
}
