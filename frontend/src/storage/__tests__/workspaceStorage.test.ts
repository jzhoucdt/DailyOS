import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { apiClient } from '../../lib/apiClient';
import { db, type DailyOSDB } from '../db';
import { syncEngine } from '../syncEngine';

it('isolates the outbox and sync cursor by both server and user', async () => {
  const databases = new Set<DailyOSDB>();
  function signIn(server: string, userId: string) {
    apiClient.setBaseUrl(server);
    apiClient.setTokens({ accessToken: 'test-token', refreshToken: 'test-refresh', userId });
    databases.add(db);
  }

  try {
    signIn('https://dailyos-one.example.test', 'user-one');
    const first = db;
    const firstEngine = syncEngine;
    await first.syncMeta.put({ id: 'sync', lastSeq: 42 });
    await firstEngine.enqueueMutation({
      entityType: 'tag', entityId: 'tag', op: 'upsert', payload: { userId: 'user-one', name: 'Private tag' },
    });

    signIn('https://dailyos-one.example.test', 'user-two');
    expect(await db.syncMeta.get('sync')).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);
    await expect(firstEngine.refreshSnapshot()).rejects.toMatchObject({ name: 'AbortError' });

    signIn('https://dailyos-two.example.test', 'user-one');
    expect(await db.syncMeta.get('sync')).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);

    signIn('https://dailyos-one.example.test', 'user-one');
    expect(await db.syncMeta.get('sync')).toEqual({ id: 'sync', lastSeq: 42 });
    expect(await db.outbox.count()).toBe(1);
  } finally {
    apiClient.setTokens(null);
    apiClient.setBaseUrl('');
    for (const database of databases) database.close();
    for (const database of databases) await database.delete();
  }
});
