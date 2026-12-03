import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../lib/apiClient';
import type { Tag } from '../../types/domain';
import { DailyOSDB } from '../db';
import { SyncEngine } from '../syncEngine';

const baseUrl = 'https://dailyos.example';
const tagFields = {
  userId: 'user-1',
  name: 'Planning',
  colorHex: '#2DBE60',
  opacity: 0.4,
  sortOrder: 0,
};

function tagRecord(id: string): Tag {
  return {
    id,
    version: 3,
    deletedAt: null,
    createdAt: '2026-11-29T12:00:00Z',
    updatedAt: '2026-11-29T12:00:00Z',
    ...tagFields,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

describe('SyncEngine', () => {
  let db: DailyOSDB;
  let engine: SyncEngine;
  let api: ApiClient;
  const fetcher = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetcher.mockReset();
    db = new DailyOSDB('DailyOSDB-sync-test');
    api = new ApiClient({ baseUrl, fetch: fetcher });
    engine = new SyncEngine({ db, api, debounceMs: 60_000 });
  });

  afterEach(async () => {
    engine.stop();
    vi.unstubAllGlobals();
    await db.delete();
  });

  it('awaits an Android mirror with the same mutation ID and wire fields while offline', async () => {
    const mirror = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('Capacitor', {
      getPlatform: () => 'android',
      Plugins: { DailyNotification: { enqueueNativeOutboxFlush: mirror } },
    });
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'session-1' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'tag-android', op: 'upsert', payload: tagFields,
    });
    expect(mirror).toHaveBeenCalledWith({
      baseUrl: `${baseUrl}/`, accessToken, refreshToken: 'refresh', sessionId: 'session-1',
      mutations: [expect.objectContaining({
        client_mutation_id: clientMutationId, entity_type: 'tag', entity_id: 'tag-android',
        payload: expect.objectContaining({ user_id: 'user-1', color_hex: '#2DBE60' }),
        status: 'pending',
      })],
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('writes the optimistic entity and its pending mutation to IndexedDB', async () => {
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag',
      entityId: 'tag-1',
      op: 'upsert',
      payload: tagFields,
    });

    expect(await db.tags.get('tag-1')).toMatchObject({ id: 'tag-1', ...tagFields });
    expect(await db.outbox.toArray()).toMatchObject([{
      clientMutationId,
      entityType: 'tag',
      entityId: 'tag-1',
      op: 'upsert',
      payload: tagFields,
      createdAt: expect.any(String),
      status: 'pending',
      retryCount: 0,
    }]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses the existing tag name for a color-only patch and refuses a nameless new tag', async () => {
    await db.tags.put(tagRecord('existing-tag'));
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'existing-tag', op: 'upsert', payload: { colorHex: '#123456' },
    });
    await expect(engine.enqueueMutation({
      entityType: 'tag', entityId: 'new-tag', op: 'upsert', payload: { colorHex: '#123456' },
    })).rejects.toThrow('Tag name is required');

    expect(await db.tags.get('new-tag')).toBeUndefined();
    expect(await db.outbox.toArray()).toMatchObject([{
      clientMutationId, payload: { colorHex: '#123456', name: tagFields.name },
    }]);
  });

  it('discards dirty tags before pushing and clears rejected results without retrying', async () => {
    const dirtyPayloads = [{}, { name: null }, { name: '' }, { name: '  ' }, { name: 7 }];
    for (const [index, payload] of dirtyPayloads.entries()) {
      const entityId = `dirty-tag-${index}`;
      const { name: _name, ...tag } = tagRecord(entityId);
      await db.tags.put({ ...tag, ...payload } as Tag);
      await db.outbox.add({
        clientMutationId: `dirty-mutation-${index}`, entityType: 'tag', entityId, op: 'upsert',
        baseVersion: null, payload: payload as Partial<Tag>, createdAt: tag.createdAt,
        status: 'pending', retryCount: 0,
      });
    }
    const rejectedId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'rejected-tag', op: 'upsert', payload: tagFields,
    });
    const acceptedId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'accepted-tag', op: 'upsert', payload: tagFields,
    });
    fetcher.mockResolvedValueOnce(Response.json({ results: [
      { client_mutation_id: rejectedId, status: 'rejected', error: 'Tag name is required' },
      { client_mutation_id: acceptedId, status: 'applied', version: 1 },
    ] }));

    await engine.pushOutbox();
    await engine.pushOutbox();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({
      mutations: [{ client_mutation_id: rejectedId }, { client_mutation_id: acceptedId }],
    });
    expect(await db.outbox.count()).toBe(0);
    expect(await db.tags.bulkGet(dirtyPayloads.map((_payload, index) => `dirty-tag-${index}`)))
      .toEqual(dirtyPayloads.map(() => undefined));
    expect(await db.tags.get('accepted-tag')).toMatchObject({ version: 1 });
  });

  it('cleans dirty local tags on startup while offline', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      const dirtyTag = { ...tagRecord('dirty-tag'), name: '' };
      await db.tags.put(dirtyTag);
      await db.outbox.add({
        clientMutationId: 'dirty-mutation', entityType: 'tag', entityId: dirtyTag.id, op: 'upsert',
        baseVersion: null, payload: { name: '' }, createdAt: dirtyTag.createdAt,
        status: 'pending', retryCount: 0,
      });
      const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'offline' }))}.signature`;
      api.setTokens({ accessToken, refreshToken: 'refresh' });

      engine.start();

      await vi.waitFor(async () => {
        expect(await db.tags.get(dirtyTag.id)).toBeUndefined();
        expect(await db.outbox.count()).toBe(0);
      });
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
  });

  it('removes an optimistic focus session when another device already started one', async () => {
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'focusSession', entityId: 'focus-loser', op: 'upsert',
      payload: { userId: 'user-1', status: 'running', mode: 'stopwatch' },
    });
    await engine.enqueueMutation({
      entityType: 'focusSession', entityId: 'focus-loser', op: 'upsert', payload: { status: 'paused' },
    });
    fetcher.mockResolvedValueOnce(Response.json({ results: [{
      client_mutation_id: clientMutationId, status: 'conflict', reason: 'focus_already_active',
    }] }));
    await engine.pushOutbox();
    expect(await db.focusSessions.get('focus-loser')).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);
  });

  it('preserves conflicting local edits and acknowledges independent mutations in the same batch', async () => {
    await db.tags.put(tagRecord('tag-1'));
    const conflictingId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'tag-1', op: 'upsert', payload: { name: 'Local edit' },
    });
    const acknowledgedId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'tag-2', op: 'upsert', payload: tagFields,
    });
    const remoteChange = {
      entityType: 'tag', entityId: 'tag-1', op: 'upsert',
      payload: { ...tagRecord('tag-1'), version: 4, name: 'Remote edit' },
    };
    fetcher.mockResolvedValueOnce(Response.json({
      results: [
        { clientMutationId: conflictingId, status: 'conflict', version: 4, change: remoteChange },
        { clientMutationId: acknowledgedId, status: 'applied', version: 1 },
      ],
    }));

    await engine.pushOutbox();

    expect(await db.tags.get('tag-1')).toMatchObject({ name: 'Local edit' });
    expect(await db.tags.get('tag-2')).toMatchObject({ version: 1 });
    expect(await db.outbox.toArray()).toMatchObject([
      { clientMutationId: conflictingId, status: 'conflict', conflictVersion: 4, remoteChange },
    ]);
  });

  it('purges legacy conflicts before pushing and pulls from the beginning', async () => {
    await db.syncMeta.put({ id: 'sync', lastSeq: 82 });
    await db.tags.put(tagRecord('tag-legacy'));
    await db.outbox.add({
      clientMutationId: 'legacy-conflict', entityType: 'tag', entityId: 'tag-legacy', op: 'upsert',
      baseVersion: 2, payload: { name: 'stale local name' }, createdAt: new Date().toISOString(),
      status: 'conflict', retryCount: 0,
    });
    fetcher.mockResolvedValueOnce(Response.json({ lastSeq: 9, changes: [{
      entityType: 'tag', entityId: 'tag-legacy', op: 'upsert',
      payload: { ...tagRecord('tag-legacy'), version: 4, name: 'server name' },
    }] }));

    await engine.pushOutbox();

    expect(fetcher.mock.calls.map(([input]) => String(input))).toEqual([
      `${baseUrl}/api/v1/sync/pull?since_seq=0`,
    ]);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.tags.get('tag-legacy')).toMatchObject({ version: 4, name: 'server name' });
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 9 });
  });

  it('converges a merged tag UUID and rewrites task references from the server entity', async () => {
    const oldTagId = 'tag-local-duplicate';
    const canonicalTag = { ...tagRecord('tag-canonical'), version: 5, colorHex: '#123456' };
    await db.tasks.put({
      id: 'task-1', version: 2, deletedAt: null, createdAt: '2026-11-29T12:00:00Z',
      updatedAt: '2026-11-29T12:00:00Z', userId: 'user-1', projectId: null,
      title: 'Use tag', content: null, priority: 0, status: 'todo', isAllDay: false,
      startAt: null, endAt: null, dueAt: null, completedAt: null, timezone: null,
      rrule: null, tagIds: [oldTagId, 'tag-other', oldTagId], reminderOffsets: [], sortOrder: 0,
    });
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag', entityId: oldTagId, op: 'upsert', payload: tagFields,
    });
    fetcher.mockResolvedValueOnce(Response.json({ results: [{
      clientMutationId, status: 'applied', version: canonicalTag.version, entity: canonicalTag,
      canonicalEntityId: canonicalTag.id,
    }] }));

    await engine.pushOutbox();

    expect(await db.tags.get(oldTagId)).toBeUndefined();
    expect(await db.tags.get(canonicalTag.id)).toEqual(canonicalTag);
    expect((await db.tasks.get('task-1'))?.tagIds).toEqual([canonicalTag.id, 'tag-other']);
  });

  it('replays the same mutation ID after a lost response and clears a duplicate acknowledgment', async () => {
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag',
      entityId: 'tag-1',
      op: 'upsert',
      payload: tagFields,
    });
    fetcher
      .mockRejectedValueOnce(new TypeError('Connection lost after send'))
      .mockResolvedValueOnce(Response.json({
        results: [{ clientMutationId, status: 'duplicate', version: 7 }],
        lastSeq: 900,
      }));

    await expect(engine.pushOutbox()).rejects.toThrow('Connection lost after send');
    expect(await db.outbox.count()).toBe(1);
    await engine.pushOutbox();

    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [input, init] of fetcher.mock.calls) {
      expect(String(input)).toBe(`${baseUrl}/api/v1/sync/push`);
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toMatchObject({
        mutations: [{ client_mutation_id: clientMutationId, entity_type: 'tag', entity_id: 'tag-1', op: 'upsert' }],
      });
    }
    expect(await db.outbox.count()).toBe(0);
    expect(await db.tags.get('tag-1')).toMatchObject({ version: 7 });
    expect((await db.syncMeta.get('sync'))?.lastSeq ?? 0).toBe(0);
  });

  it('persists the server cursor, including after an empty delta', async () => {
    await db.syncMeta.put({ id: 'sync', lastSeq: 12 });
    const tag = tagRecord('tag-1');
    fetcher
      .mockResolvedValueOnce(Response.json({
        lastSeq: 34,
        changes: [{ entityType: 'tag', entityId: tag.id, op: 'upsert', payload: tag }],
      }))
      .mockResolvedValueOnce(Response.json({ lastSeq: 56, changes: [] }));

    await engine.pullDelta();
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 34 });
    expect(await db.tags.get(tag.id)).toEqual(tag);
    await engine.pullDelta();
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 56 });

    expect(fetcher.mock.calls.map(([input]) => String(input))).toEqual([
      `${baseUrl}/api/v1/sync/pull?since_seq=12`,
      `${baseUrl}/api/v1/sync/pull?since_seq=34`,
    ]);
  });

  it('resets the cursor and pulls after a failed initial push without navigator', async () => {
    vi.stubGlobal('navigator', undefined);
    await db.syncMeta.put({ id: 'sync', lastSeq: 82 });
    const clientMutationId = 'login-mutation';
    await db.tags.put({ ...tagRecord('tag-login'), version: 0 });
    await db.outbox.add({
      clientMutationId, entityType: 'tag', entityId: 'tag-login', op: 'upsert', baseVersion: null,
      payload: tagFields, createdAt: new Date().toISOString(), status: 'pending', retryCount: 0,
    });
    engine = new SyncEngine({ db, api, debounceMs: 0 });
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'session-login' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    const pullStarted = deferred<void>();
    const pullResponse = deferred<Response>();
    fetcher
      .mockResolvedValueOnce(Response.json({ detail: 'temporarily unavailable' }, { status: 503 }))
      .mockImplementationOnce(async () => {
        pullStarted.resolve();
        return pullResponse.promise;
      });

    engine.start();
    await pullStarted.promise;
    expect(fetcher).toHaveBeenCalledTimes(2);
    pullResponse.resolve(Response.json({ lastSeq: 7, changes: [] }));
    await vi.waitFor(async () => expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 7 }));
    engine.stop();

    expect(fetcher.mock.calls.map(([input]) => String(input))).toEqual([
      `${baseUrl}/api/v1/sync/push`,
      `${baseUrl}/api/v1/sync/pull?since_seq=0`,
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({
      mutations: [{ client_mutation_id: clientMutationId }],
    });
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 7 });
  });

  it('clears periodic and lifecycle sync work when stopped', () => {
    const setInterval = vi.spyOn(globalThis, 'setInterval');
    const clearInterval = vi.spyOn(globalThis, 'clearInterval');
    const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', sid: 'session-cleanup' }))}.signature`;
    api.setTokens({ accessToken, refreshToken: 'refresh' });
    engine.start();
    const periodicTimer = setInterval.mock.results[0]?.value;
    expect(setInterval).toHaveBeenCalledWith(expect.any(Function), 30_000);

    engine.stop();

    expect(clearInterval).toHaveBeenCalledWith(periodicTimer);
    setInterval.mockRestore();
    clearInterval.mockRestore();
  });

  it('decodes the production snake-case sync response and cursor', async () => {
    const tag = tagRecord('snake-tag');
    fetcher.mockResolvedValueOnce(Response.json({
      latest_seq: 9,
      has_more: false,
      changes: [{
        seq: 9,
        entity_type: 'tag',
        entity_id: tag.id,
        op: 'upsert',
        payload: {
          id: tag.id, version: tag.version, user_id: tag.userId, name: tag.name,
          color_hex: tag.colorHex, opacity: tag.opacity, sort_order: tag.sortOrder,
          created_at: tag.createdAt, updated_at: tag.updatedAt, deleted_at: tag.deletedAt,
        },
      }],
    }));

    await engine.pullDelta();

    expect(await db.tags.get(tag.id)).toEqual(tag);
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 9 });
  });

  it('falls back to a full snapshot and preserves queued changes on resync_required', async () => {
    await db.syncMeta.put({ id: 'sync', lastSeq: 100 });
    await db.tags.put(tagRecord('stale-tag'));
    const clientMutationId = await engine.enqueueMutation({
      entityType: 'tag', entityId: 'offline-tag', op: 'upsert', payload: tagFields,
    });
    const tag = tagRecord('current-tag');
    fetcher
      .mockResolvedValueOnce(Response.json({ detail: { code: 'resync_required' } }, { status: 410 }))
      .mockResolvedValueOnce(Response.json({
        latest_seq: 14,
        entities: { tags: [tag] },
      }));

    await engine.pullDelta();

    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 14 });
    expect(await db.tags.get('stale-tag')).toBeUndefined();
    expect(await db.tags.get('current-tag')).toEqual(tag);
    expect(await db.tags.get('offline-tag')).toMatchObject(tagFields);
    expect(await db.outbox.where('clientMutationId').equals(clientMutationId).first()).toMatchObject({ status: 'pending' });
    expect(fetcher.mock.calls.map(([input]) => String(input))).toEqual([
      `${baseUrl}/api/v1/sync/pull?since_seq=100`,
      `${baseUrl}/api/v1/sync/snapshot`,
    ]);
  });
});

describe('ApiClient refresh lock', () => {
  it('shares one refresh across concurrent 401s and retries a late 401 with the rotated token', async () => {
    const refreshStarted = deferred<void>();
    const refreshResponse = deferred<Response>();
    const lateUnauthorized = deferred<Response>();
    const unauthorized = () => Response.json({ detail: 'Expired' }, { status: 401 });
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const { pathname } = new URL(String(input));
      if (pathname === '/api/v1/auth/refresh') {
        refreshStarted.resolve();
        return refreshResponse.promise;
      }

      const bearer = new Headers(init?.headers).get('Authorization');
      if (bearer === 'Bearer access-after-refresh') return Response.json({ pathname });
      expect(bearer).toBe('Bearer expired-access');
      return pathname === '/late' ? lateUnauthorized.promise : unauthorized();
    });
    const api = new ApiClient({
      baseUrl,
      fetch: fetcher,
      tokens: { accessToken: 'expired-access', refreshToken: 'refresh-before-rotation' },
    });

    const first = api.request('/one');
    const second = api.request('/two');
    const late = api.request('/late');
    await refreshStarted.promise;
    refreshResponse.resolve(Response.json({
      access_token: 'access-after-refresh',
      refresh_token: 'refresh-after-rotation',
    }));
    await expect(Promise.all([first, second])).resolves.toEqual([
      { pathname: '/one' },
      { pathname: '/two' },
    ]);
    lateUnauthorized.resolve(unauthorized());
    await expect(late).resolves.toEqual({ pathname: '/late' });

    const refreshCalls = fetcher.mock.calls.filter(([input]) => String(input).endsWith('/api/v1/auth/refresh'));
    expect(refreshCalls).toHaveLength(1);
    expect(JSON.parse(String(refreshCalls[0]?.[1]?.body))).toEqual({ refresh_token: 'refresh-before-rotation' });
  });
});
