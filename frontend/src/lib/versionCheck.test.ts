import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { GITEE_LATEST_API, GITEE_RELEASES_PAGE, GITHUB_LATEST_API, GITHUB_RELEASES_PAGE } from './releaseCheck';
import { runVersionCheck } from './versionCheck';
import { describeServer, describeVersion } from './versionMessages';
import { UPGRADE_COMMAND } from './versionStatus';

const json = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;
const release = (tag: string) => ({ tag_name: tag, html_url: `https://github.com/jzhoucdt/DailyOS/releases/tag/${tag}`, body: '' });

function fetcherFor(latestTag: string | null) {
  return vi.fn(async (input: RequestInfo | URL) => {
    if (latestTag && String(input) === GITHUB_LATEST_API) return json(release(latestTag));
    if (String(input) === GITEE_LATEST_API) return json({}, false);
    throw new Error('offline');
  }) as unknown as typeof globalThis.fetch;
}

const serverAt = (version: string | null) => async () => (version ? { version } : {});

beforeEach(() => {
  localStorage.clear();
  useI18nStore.getState().setLanguage('zh-CN');
});
afterEach(() => useI18nStore.getState().setLanguage('system'));

describe('runVersionCheck + describeVersion', () => {
  it('state 1: asks to upgrade the server first, with the copyable command and changelog link', async () => {
    const result = await runVersionCheck({ client: '0.1.9', request: serverAt('0.1.9'), fetcher: fetcherFor('v0.1.11') });
    expect(result.state).toBe('server-upgrade');
    const notice = describeVersion(result);
    expect(notice?.message).toContain('v0.1.11');
    expect(notice?.message).toContain('当前服务端 v0.1.9');
    expect(notice?.message).toContain('请先升级服务端');
    expect(notice?.copyCommand).toBe(UPGRADE_COMMAND);
    expect(notice?.copyCommand).toBe('git pull && docker compose up -d --build');
    expect(notice?.linkUrl).toBe('https://github.com/jzhoucdt/DailyOS/releases/tag/v0.1.11');
  });

  it('state 2: server already upgraded, client should download the latest', async () => {
    const result = await runVersionCheck({ client: '0.1.9', request: serverAt('0.1.11'), fetcher: fetcherFor('v0.1.11') });
    expect(result.state).toBe('client-upgrade');
    const notice = describeVersion(result);
    expect(notice?.message).toBe('服务端已升级至 v0.1.11，点击前往下载最新客户端');
    expect(notice?.copyCommand).toBeNull();
    expect(notice?.linkUrl).toContain('/releases/tag/v0.1.11');
  });

  it('state 3: client newer than server gets a gentle hint with no link', async () => {
    const result = await runVersionCheck({ client: '0.1.11', request: serverAt('0.1.9'), fetcher: fetcherFor('v0.1.9') });
    expect(result.state).toBe('client-ahead');
    expect(describeVersion(result)).toMatchObject({ message: '当前客户端版本高于服务端，建议尽快升级服务端以启用全部新功能', linkUrl: null, copyCommand: null });
  });

  it('up to date shows nothing', async () => {
    const result = await runVersionCheck({ client: '0.1.11', request: serverAt('0.1.11'), fetcher: fetcherFor('v0.1.11') });
    expect(result.state).toBe('up-to-date');
    expect(describeVersion(result)).toBeNull();
  });

  it('offline: no release info, still classifies client vs server, and the server-upgrade banner never appears', async () => {
    const ahead = await runVersionCheck({ client: '0.1.11', request: serverAt('0.1.9'), fetcher: fetcherFor(null) });
    expect(ahead.offline).toBe(true);
    expect(ahead.state).toBe('client-ahead');
    const behind = await runVersionCheck({ client: '0.1.9', request: serverAt('0.1.11'), fetcher: fetcherFor(null) });
    expect(behind.state).toBe('client-upgrade');
    expect(describeVersion(behind)?.linkUrl).toBe(GITHUB_RELEASES_PAGE);
    const same = await runVersionCheck({ client: '0.1.11', request: serverAt('0.1.11'), fetcher: fetcherFor(null) });
    expect(describeVersion(same)).toBeNull();
  });

  it('serverOnly never touches GitHub/Gitee and only reports client-ahead / client-upgrade', async () => {
    const fetcher = fetcherFor('v0.9.9');
    const ahead = await runVersionCheck({ client: '0.1.11', request: serverAt('0.1.9'), fetcher, serverOnly: true });
    expect(fetcher).not.toHaveBeenCalled();
    expect(ahead).toMatchObject({ state: 'client-ahead', latest: null, offline: false });
    expect(describeVersion(ahead)?.message).toBe('当前客户端版本高于服务端，建议尽快升级服务端以启用全部新功能');
    const same = await runVersionCheck({ client: '0.1.11', request: serverAt('0.1.11'), fetcher, serverOnly: true });
    expect(describeVersion(same)).toBeNull();
  });

  it('unreachable server (request rejects) stays silent', async () => {
    const down = async () => { throw new Error('connection refused'); };
    const result = await runVersionCheck({ client: '0.1.11', request: down, fetcher: fetcherFor('v0.2.0') });
    expect(result).toMatchObject({ state: 'unknown', server: null, legacy: false });
    expect(describeVersion(result)).toBeNull();
    expect(describeServer(result)).toBeNull();
  });

  it('legacy v0.1.9 server (200 without version) + release available -> state 1 with command and link', async () => {
    const result = await runVersionCheck({ client: '0.1.11', request: serverAt(null), fetcher: fetcherFor('v0.1.11') });
    expect(result).toMatchObject({ state: 'server-upgrade', server: null, legacy: true });
    const notice = describeVersion(result);
    expect(notice?.message).toContain('发现新版本 v0.1.11');
    expect(notice?.message).toContain('当前服务端版本较旧');
    expect(notice?.message).toContain('请先升级服务端');
    expect(notice?.copyCommand).toBe(UPGRADE_COMMAND);
    expect(notice?.linkUrl).toBe('https://github.com/jzhoucdt/DailyOS/releases/tag/v0.1.11');
    expect(describeServer(result)).toBe('服务端 旧版本 (< 0.1.10)');
  });

  it('legacy server + serverOnly (no release lookup) -> state 3 gentle hint', async () => {
    const fetcher = fetcherFor('v0.1.11');
    const result = await runVersionCheck({ client: '0.1.11', request: serverAt(null), fetcher, serverOnly: true });
    expect(fetcher).not.toHaveBeenCalled();
    expect(result).toMatchObject({ state: 'client-ahead', legacy: true });
    expect(describeVersion(result)).toMatchObject({ message: '当前客户端版本高于服务端，建议尽快升级服务端以启用全部新功能', linkUrl: null, copyCommand: null });
  });

  it('legacy server + offline (no release info) -> state 3 gentle hint', async () => {
    const result = await runVersionCheck({ client: '0.1.11', request: serverAt(null), fetcher: fetcherFor(null) });
    expect(result).toMatchObject({ state: 'client-ahead', legacy: true, offline: true });
    expect(describeVersion(result)?.message).toBe('当前客户端版本高于服务端，建议尽快升级服务端以启用全部新功能');
  });

  it('client-upgrade only links the release when it is not older than the server', async () => {
    const stale = await runVersionCheck({ client: '0.1.9', request: serverAt('0.1.11'), fetcher: fetcherFor('v0.1.9') });
    expect(stale.state).toBe('client-upgrade');
    expect(describeVersion(stale)?.message).toContain('v0.1.11');
    expect(describeVersion(stale)?.linkUrl).toBe(GITHUB_RELEASES_PAGE);
    const fresh = await runVersionCheck({ client: '0.1.9', request: serverAt('0.1.11'), fetcher: fetcherFor('v0.1.11'), force: true });
    expect(describeVersion(fresh)?.linkUrl).toBe('https://github.com/jzhoucdt/DailyOS/releases/tag/v0.1.11');
    const newer = await runVersionCheck({ client: '0.1.9', request: serverAt('0.1.11'), fetcher: fetcherFor('v0.1.13'), force: true });
    expect(describeVersion(newer)?.linkUrl).toBe('https://github.com/jzhoucdt/DailyOS/releases/tag/v0.1.13');
  });

  it('client-upgrade fallback uses the Gitee Releases index when the stale release came from Gitee', async () => {
    const giteeOnly = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === GITEE_LATEST_API) return json({ tag_name: 'v0.1.9', html_url: 'https://gitee.com/jzhoucdt/DailyOS/releases/tag/v0.1.9', body: '' });
      return json({}, false);
    }) as unknown as typeof globalThis.fetch;
    const result = await runVersionCheck({ client: '0.1.9', request: serverAt('0.1.11'), fetcher: giteeOnly });
    expect(result.latest?.source).toBe('gitee');
    expect(describeVersion(result)?.linkUrl).toBe(GITEE_RELEASES_PAGE);
  });

  it('force bypasses the 24h cache; automatic checks reuse it', async () => {
    const first = fetcherFor('v0.1.11');
    await runVersionCheck({ client: '0.1.9', request: serverAt('0.1.9'), fetcher: first });
    const cached = fetcherFor('v0.1.13');
    const auto = await runVersionCheck({ client: '0.1.9', request: serverAt('0.1.9'), fetcher: cached });
    expect(auto.latest?.version).toBe('0.1.11');
    expect(cached).not.toHaveBeenCalled();
    const manual = await runVersionCheck({ client: '0.1.9', request: serverAt('0.1.9'), fetcher: cached, force: true });
    expect(manual.latest?.version).toBe('0.1.13');
  });
});
