import { compareSemver } from './appUpdater';

export type VersionState = 'server-upgrade' | 'client-upgrade' | 'client-ahead' | 'up-to-date' | 'unknown';

/** Servers older than this release do not report `version` on healthz / auth/config. */
export const LEGACY_SERVER_BELOW = '0.1.10';

export interface VersionInput {
  client: string;
  server?: string | null;
  latest?: string | null;
  /** The server answered HTTP 200 JSON but without a version field: a pre-0.1.10 server. */
  legacy?: boolean;
}

/** Returns a bare x.y.z string (no leading v), or null when the value is not a version. */
export function normalizeVersion(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim().replace(/^v/i, '') : '';
  return /^\d+(\.\d+)*/.test(text) ? text : null;
}

/**
 * Server-first: a pending server upgrade always wins over client hints.
 * An unreachable server (no version, not legacy) stays silent. A legacy server (reachable, no version) is older than
 * LEGACY_SERVER_BELOW: a release at or above that means upgrade the server first, otherwise the client is ahead.
 */
export function classifyVersions({ client, server, latest, legacy = false }: VersionInput): VersionState {
  const current = normalizeVersion(client);
  const host = normalizeVersion(server);
  const newest = normalizeVersion(latest);
  if (!host) {
    if (!legacy) return 'unknown';
    if (newest && compareSemver(newest, LEGACY_SERVER_BELOW) >= 0) return 'server-upgrade';
    if (current && compareSemver(current, LEGACY_SERVER_BELOW) >= 0) return 'client-ahead';
    return 'unknown';
  }
  if (newest && compareSemver(newest, host) > 0) return 'server-upgrade';
  if (current && compareSemver(current, host) > 0) return 'client-ahead';
  if (current && compareSemver(current, host) < 0) return 'client-upgrade';
  return 'up-to-date';
}

export type VersionRequest = (path: string) => Promise<unknown>;

export interface ServerInfo {
  /** Normalized server version, or null when none was reported. */
  version: string | null;
  /** True when the server answered with a JSON object but no version on any endpoint (pre-0.1.10 server). */
  legacy: boolean;
}

/**
 * Reads the server version from healthz, then auth/config. Never throws.
 * Network errors / non-200 responses (request rejects) mean "unknown"; a JSON object without `version` means "legacy".
 */
export async function fetchServerInfo(request: VersionRequest): Promise<ServerInfo> {
  let legacy = false;
  for (const path of ['/api/v1/healthz', '/api/v1/auth/config']) {
    try {
      const body = await request(path);
      const version = normalizeVersion((body as { version?: unknown } | null)?.version);
      if (version) return { version, legacy: false };
      if (body && typeof body === 'object' && !Array.isArray(body)) legacy = true;
    } catch { /* unreachable or non-200: try the next endpoint */ }
  }
  return { version: null, legacy };
}

/** Convenience wrapper: the reported server version, or null when unknown or legacy. */
export async function fetchServerVersion(request: VersionRequest): Promise<string | null> {
  return (await fetchServerInfo(request)).version;
}

const hintKey = 'dailyos-version-hint-dismissed';

export const hintId = (state: VersionState, version: string) => `${state}:${version}`;

export function isHintDismissed(id: string): boolean {
  try { return globalThis.localStorage?.getItem(hintKey) === id; } catch { return false; }
}

export function dismissHint(id: string): void {
  try { globalThis.localStorage?.setItem(hintKey, id); } catch { /* shown again next session */ }
}

export const UPGRADE_COMMAND = 'git pull && docker compose up -d --build';

export async function copyText(text: string): Promise<boolean> {
  try { await globalThis.navigator.clipboard.writeText(text); return true; } catch { return false; }
}
