import { beforeEach, describe, expect, it } from 'vitest';
import { compareSemver } from './appUpdater';
import { classifyVersions, dismissHint, fetchServerInfo, fetchServerVersion, hintId, isHintDismissed, normalizeVersion } from './versionStatus';

describe('semver comparison', () => {
  it('ignores a leading v and pre-release suffixes', () => {
    expect(compareSemver('v0.1.11', '0.1.9')).toBe(1);
    expect(compareSemver('0.1.9', 'v0.1.11')).toBe(-1);
    expect(compareSemver('V1.0.0', '1.0.0-rc.1')).toBe(0);
    expect(compareSemver('0.2', '0.2.0')).toBe(0);
  });
  it('compares numerically, not lexically', () => {
    expect(compareSemver('0.1.11', '0.1.9')).toBeGreaterThan(0);
    expect(compareSemver('0.10.0', '0.9.9')).toBeGreaterThan(0);
  });
});

describe('normalizeVersion', () => {
  it('strips v and rejects non-versions', () => {
    expect(normalizeVersion(' v0.1.11 ')).toBe('0.1.11');
    expect(normalizeVersion('latest')).toBeNull();
    expect(normalizeVersion(undefined)).toBeNull();
    expect(normalizeVersion(12)).toBeNull();
  });
});

describe('classifyVersions', () => {
  it('state 1: latest release is newer than the server (server wins over client hints)', () => {
    expect(classifyVersions({ client: '0.1.11', server: '0.1.9', latest: '0.1.11' })).toBe('server-upgrade');
    expect(classifyVersions({ client: '0.1.9', server: '0.1.9', latest: 'v0.1.11' })).toBe('server-upgrade');
  });
  it('state 2: server is current but the client is older', () => {
    expect(classifyVersions({ client: '0.1.9', server: '0.1.11', latest: '0.1.11' })).toBe('client-upgrade');
    expect(classifyVersions({ client: '0.1.9', server: '0.1.11', latest: null })).toBe('client-upgrade');
  });
  it('state 3: client is newer than the server and nothing newer is released', () => {
    expect(classifyVersions({ client: '0.1.11', server: '0.1.9', latest: '0.1.9' })).toBe('client-ahead');
    expect(classifyVersions({ client: '0.1.11', server: '0.1.9', latest: null })).toBe('client-ahead');
  });
  it('up to date when all versions match', () => {
    expect(classifyVersions({ client: '0.1.11', server: '0.1.11', latest: '0.1.11' })).toBe('up-to-date');
  });
  it('stays unknown without a server version', () => {
    expect(classifyVersions({ client: '0.1.11', server: null, latest: '0.2.0' })).toBe('unknown');
  });
});

describe('fetchServerVersion', () => {
  it('prefers healthz and falls back to auth/config', async () => {
    const calls: string[] = [];
    const version = await fetchServerVersion(async (path) => {
      calls.push(path);
      if (path.endsWith('healthz')) throw new Error('down');
      return { version: 'v0.1.11' };
    });
    expect(version).toBe('0.1.11');
    expect(calls).toEqual(['/api/v1/healthz', '/api/v1/auth/config']);
  });
  it('resolves null (never throws) when no endpoint reports a version', async () => {
    expect(await fetchServerVersion(async () => ({ status: 'ok' }))).toBeNull();
    expect(await fetchServerVersion(async () => { throw new Error('offline'); })).toBeNull();
  });
});

describe('legacy (pre-0.1.10) server', () => {
  it('classifyVersions: legacy + newer release -> server-upgrade', () => {
    expect(classifyVersions({ client: '0.1.11', server: null, latest: '0.1.11', legacy: true })).toBe('server-upgrade');
    expect(classifyVersions({ client: '0.1.9', server: null, latest: 'v0.1.11', legacy: true })).toBe('server-upgrade');
  });
  it('classifyVersions: legacy without a release -> client-ahead when the client is 0.1.10+', () => {
    expect(classifyVersions({ client: '0.1.10', server: null, latest: null, legacy: true })).toBe('client-ahead');
  });
  it('classifyVersions: unreachable (not legacy) stays unknown', () => {
    expect(classifyVersions({ client: '0.1.11', server: null, latest: '0.1.11', legacy: false })).toBe('unknown');
    expect(classifyVersions({ client: '0.1.11', server: null, latest: '0.1.11' })).toBe('unknown');
  });
  it('classifyVersions: legacy with an old client and no newer release stays silent', () => {
    expect(classifyVersions({ client: '0.1.9', server: null, latest: '0.1.9', legacy: true })).toBe('unknown');
  });
  it('fetchServerInfo: HTTP 200 JSON without version is legacy', async () => {
    expect(await fetchServerInfo(async () => ({ status: 'ok' }))).toEqual({ version: null, legacy: true });
    const paths: string[] = [];
    const info = await fetchServerInfo(async (path) => {
      paths.push(path);
      if (path.endsWith('healthz')) return { status: 'ok' };
      return { auth_mode: 'local' };
    });
    expect(info).toEqual({ version: null, legacy: true });
    expect(paths).toEqual(['/api/v1/healthz', '/api/v1/auth/config']);
  });
  it('fetchServerInfo: network errors / non-200 (request rejects) are unknown, not legacy', async () => {
    expect(await fetchServerInfo(async () => { throw new Error('offline'); })).toEqual({ version: null, legacy: false });
    expect(await fetchServerInfo(async () => null)).toEqual({ version: null, legacy: false });
    expect(await fetchServerInfo(async () => 'not json object')).toEqual({ version: null, legacy: false });
  });
  it('fetchServerInfo: a reported version always wins over legacy', async () => {
    const info = await fetchServerInfo(async (path) => {
      if (path.endsWith('healthz')) return { status: 'ok' };
      return { version: 'v0.1.11' };
    });
    expect(info).toEqual({ version: '0.1.11', legacy: false });
  });
});

describe('per-version dismissal', () => {
  beforeEach(() => localStorage.clear());
  it('only hides the dismissed version hint', () => {
    const id = hintId('server-upgrade', '0.1.11');
    expect(isHintDismissed(id)).toBe(false);
    dismissHint(id);
    expect(isHintDismissed(id)).toBe(true);
    expect(isHintDismissed(hintId('server-upgrade', '0.1.12'))).toBe(false);
  });
});
