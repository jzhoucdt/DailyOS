import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from './apiClient';
import { requestTimeoutMs } from './requestTimeout';

const baseUrl = 'https://daily.example.com';
const accessToken = `header.${btoa(JSON.stringify({ sid: 'current' }))}.signature`;
const tokens = { accessToken, refreshToken: 'refresh' };

describe('ApiClient server normalization', () => {
  it.each([
    ['192.168.1.10:8080', 'http://192.168.1.10:8080'],
    ['10.0.0.5:8000', 'http://10.0.0.5:8000'],
    ['172.16.0.2:8080', 'http://172.16.0.2:8080'],
    ['172.31.255.1:8080', 'http://172.31.255.1:8080'],
    ['172.15.0.1', 'https://172.15.0.1'],
    ['172.32.0.1', 'https://172.32.0.1'],
    ['127.0.0.1:8000', 'http://127.0.0.1:8000'],
    ['127.255.0.1:443', 'http://127.255.0.1:443'],
    ['localhost:8000', 'http://localhost:8000'],
    ['nas.local:8080', 'http://nas.local:8080'],
    ['NAS.LOCAL:8080/', 'http://nas.local:8080'],
    ['daily.example.com', 'https://daily.example.com'],
    ['192.168.1.10.example.com', 'https://192.168.1.10.example.com'],
    ['http://daily.example.com', 'http://daily.example.com'],
    ['https://192.168.1.10:8443', 'https://192.168.1.10:8443'],
    ['HTTPS://NAS.LOCAL', 'https://nas.local'],
  ])('normalizes %s to %s', (input, expected) => {
    const client = new ApiClient({ baseUrl });
    client.setBaseUrl(input);
    expect(client.getConfiguredBaseUrl()).toBe(expected);
  });

  it.each(['nas.local:8080/daily', '127.0.0.256', 'user@nas.local', 'nas.local?query', 'nas.local#hash'])(
    'rejects %s', input => {
      const client = new ApiClient({ baseUrl });
      expect(() => client.setBaseUrl(input)).toThrow(TypeError);
    },
  );
});

describe('ApiClient request lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('times out a response whose body never finishes', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(new ReadableStream()));
    const client = new ApiClient({ baseUrl, fetch });
    const result = expect(client.request('/test')).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(requestTimeoutMs);
    await result;
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it('forwards caller abort even if the transport stays pending', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValue(new Promise(() => {}));
    const client = new ApiClient({ baseUrl, fetch });
    const caller = new AbortController();
    const result = expect(client.request('/test', { signal: caller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    await Promise.resolve();
    caller.abort();
    await result;
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it('bounds a stalled token refresh and permits a later retry', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: 'new-access', refresh_token: 'new-refresh' }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    const client = new ApiClient({ baseUrl, fetch, tokens });
    const result = expect(client.request('/test')).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(requestTimeoutMs);
    await result;
    expect(String(fetch.mock.calls[1]?.[0])).toBe(`${baseUrl}/api/v1/auth/refresh`);
    expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    await expect(client.request('/test')).resolves.toEqual({ ok: true });
    expect(client.getRefreshToken()).toBe('new-refresh');
  });

  it('clears persisted session credentials only when revoking the current device', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const client = new ApiClient({ baseUrl, fetch, tokens, persistSession: true });
    await client.revokeSession('other');
    expect(client.getAccessToken()).toBe(accessToken);
    expect(localStorage.getItem('dailyos-api-session')).toContain(accessToken);
    await client.revokeSession();
    expect(fetch.mock.calls.map(([url, init]) => [String(url), init?.method])).toEqual([
      [`${baseUrl}/api/v1/auth/sessions/other`, 'DELETE'],
      [`${baseUrl}/api/v1/auth/sessions/current`, 'DELETE'],
    ]);
    expect(client.getAccessToken()).toBeUndefined();
    expect(localStorage.getItem('dailyos-api-session')).toBeNull();
  });

  it('revokes other sessions without clearing current credentials', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ revoked_count: 2 }));
    const client = new ApiClient({ baseUrl, fetch, tokens, persistSession: true });
    await expect(client.revokeOtherSessions()).resolves.toEqual({ revoked_count: 2 });
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe(`${baseUrl}/api/v1/auth/sessions/revoke-others`);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${accessToken}`);
    expect(client.getAccessToken()).toBe(accessToken);
  });

  it('clears local credentials and notifies listeners after account revocation', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({ detail: 'Account is disabled' }, { status: 403 }),
    );
    const client = new ApiClient({ baseUrl, fetch, tokens, persistSession: true });
    const revoked = vi.fn();
    client.subscribeRevocation(revoked);

    await expect(client.request('/api/v1/me')).rejects.toMatchObject({ status: 403 });

    expect(client.getAccessToken()).toBeUndefined();
    expect(localStorage.getItem('dailyos-api-session')).toBeNull();
    expect(revoked).toHaveBeenCalledExactlyOnceWith('account-suspended');
  });
});
