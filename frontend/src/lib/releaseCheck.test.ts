import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkLatestReleaseFromHosts, GITEE_LATEST_API, GITHUB_LATEST_API, RELEASE_CACHE_KEY, RELEASE_CACHE_TTL_MS } from './releaseCheck';

const json = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;
const github = { tag_name: 'v0.1.10', html_url: 'https://github.com/jzhoucdt/DailyOS/releases/tag/v0.1.10', body: 'notes' };
const gitee = { tag_name: 'v0.1.10', body: 'gitee notes' };

function router(handlers: Record<string, () => Promise<Response>>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const handler = handlers[String(input)];
    if (!handler) throw new Error(`unexpected ${String(input)}`);
    return handler();
  }) as unknown as typeof globalThis.fetch & ReturnType<typeof vi.fn>;
}

beforeEach(() => localStorage.clear());

describe('checkLatestReleaseFromHosts', () => {
  it('uses GitHub first and links to its release page', async () => {
    const fetcher = router({ [GITHUB_LATEST_API]: async () => json(github) });
    const { release, fromCache } = await checkLatestReleaseFromHosts({ fetcher });
    expect(fromCache).toBe(false);
    expect(release).toMatchObject({ version: '0.1.10', source: 'github', url: github.html_url });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['non-200', async () => json({}, false)],
    ['network error', async () => { throw new Error('blocked'); }],
    ['malformed body', async () => json({ nope: true })],
  ])('falls back to Gitee when GitHub returns %s', async (_name, failing) => {
    const fetcher = router({ [GITHUB_LATEST_API]: failing, [GITEE_LATEST_API]: async () => json(gitee) });
    const { release } = await checkLatestReleaseFromHosts({ fetcher });
    expect(release).toMatchObject({ version: '0.1.10', source: 'gitee', url: 'https://gitee.com/jzhoucdt/DailyOS/releases/tag/v0.1.10' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('falls back when GitHub times out', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === GITHUB_LATEST_API) {
        return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
      }
      return json(gitee);
    }) as unknown as typeof globalThis.fetch;
    const { release } = await checkLatestReleaseFromHosts({ fetcher, timeoutMs: 20 });
    expect(release?.source).toBe('gitee');
  });

  it('stays silent (null, no throw, no cache) when both sources fail', async () => {
    const fetcher = router({ [GITHUB_LATEST_API]: async () => { throw new Error('offline'); }, [GITEE_LATEST_API]: async () => json({}, false) });
    await expect(checkLatestReleaseFromHosts({ fetcher })).resolves.toEqual({ release: null, fromCache: false });
    expect(localStorage.getItem(RELEASE_CACHE_KEY)).toBeNull();
  });

  it('serves a fresh result from the 24h cache without touching the network', async () => {
    const first = router({ [GITHUB_LATEST_API]: async () => json(github) });
    await checkLatestReleaseFromHosts({ fetcher: first, now: () => 1_000 });
    const second = router({});
    const { release, fromCache } = await checkLatestReleaseFromHosts({ fetcher: second, now: () => 1_000 + RELEASE_CACHE_TTL_MS - 1 });
    expect(fromCache).toBe(true);
    expect(release?.version).toBe('0.1.10');
    expect(second).not.toHaveBeenCalled();
  });

  it('refetches once the cache is 24h old', async () => {
    await checkLatestReleaseFromHosts({ fetcher: router({ [GITHUB_LATEST_API]: async () => json(github) }), now: () => 1_000 });
    const next = router({ [GITHUB_LATEST_API]: async () => json({ ...github, tag_name: 'v0.1.11' }) });
    const { release, fromCache } = await checkLatestReleaseFromHosts({ fetcher: next, now: () => 1_000 + RELEASE_CACHE_TTL_MS });
    expect(fromCache).toBe(false);
    expect(release?.version).toBe('0.1.11');
  });

  it('manual force bypasses a fresh cache and refreshes it', async () => {
    await checkLatestReleaseFromHosts({ fetcher: router({ [GITHUB_LATEST_API]: async () => json(github) }), now: () => 1_000 });
    const fetcher = router({ [GITHUB_LATEST_API]: async () => json({ ...github, tag_name: 'v0.2.0' }) });
    const { release, fromCache } = await checkLatestReleaseFromHosts({ fetcher, force: true, now: () => 2_000 });
    expect(fromCache).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(release?.version).toBe('0.2.0');
    const after = await checkLatestReleaseFromHosts({ fetcher: router({}), now: () => 3_000 });
    expect(after.release?.version).toBe('0.2.0');
  });

  it('ignores a corrupted cache entry', async () => {
    localStorage.setItem(RELEASE_CACHE_KEY, '{not json');
    const fetcher = router({ [GITHUB_LATEST_API]: async () => json(github) });
    expect((await checkLatestReleaseFromHosts({ fetcher })).release?.version).toBe('0.1.10');
  });
});
