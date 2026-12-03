// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../lib/apiClient';
import { DailyOSDB } from '../storage/db';
import { SyncEngine } from '../storage/syncEngine';
import { demoFetch, demoTokens } from './demoApi';
import { demoStorageKey, initializeDemoState, readDemoState, resetDemoState, setDemoLanguage } from './demoStore';

function storageStub() {
  const rows = new Map<string, string>();
  return {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => rows.set(key, value),
    removeItem: (key: string) => rows.delete(key),
  };
}

async function request(path: string, method = 'GET', payload?: unknown) {
  const response = await demoFetch(path, {
    method, headers: { 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  expect(response.ok).toBe(true);
  return response.status === 204 ? undefined : response.json();
}

const sync = '/api/v1/sync';
const day = new Date(2026, 6, 7, 12);
const mutate = (...mutations: object[]) => request(sync + '/push', 'POST', { mutations });

describe('demo API', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', storageStub());
    resetDemoState('en-US', day);
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([
    ['project', { name: 'Product', is_folder: true, sort_order: 4 }, { name: 'Product Delivery', sort_order: 1 }],
    ['task', { title: 'Plan a release', status: 'todo', tag_ids_json: ['review'] }, {
      status: 'completed', start_at: '2026-07-07T13:00:00.000Z', due_at: '2026-07-07T14:00:00.000Z', is_all_day: false,
    }],
    ['subtask', { title: 'Draft checklist', task_id: 'release', is_completed: false }, { is_completed: true }],
    ['habit', { name: 'Sketch', target_count: 1, frequency_json: { type: 'daily' } }, { target_count: 2 }],
    ['habit_checkin', { habit_id: 'daily', checkin_date: '2026-07-07', count: 1 }, { count: 2 }],
    ['focus_session', { status: 'running', mode: 'pomodoro', actual_seconds: 0 }, { status: 'completed', actual_seconds: 1500 }],
    ['smart_filter', { name: 'Important', query_json: { priorities: [3] } }, { query_json: { priorities: [2, 3] } }],
  ])('persists %s creates, updates and deletes through the sync transport', async (type, create, update) => {
    const id = crypto.randomUUID();
    const seedSnapshot = await request(sync + '/snapshot');
    const cursor = seedSnapshot.latest_seq;
    const initial = { client_mutation_id: 'create', entity_type: type, entity_id: id, op: 'upsert', payload: create };
    const added = await mutate(initial);
    expect(added.results).toMatchObject([{ status: 'applied', version: 1 }]);
    const replay = await mutate(initial);
    expect(replay.results).toMatchObject([{ status: 'duplicate', version: 1 }]);

    const edited = await mutate({ ...initial, client_mutation_id: 'edit', base_version: 1, payload: update });
    expect(edited.results).toMatchObject([{ status: 'applied', version: 2, entity: { id, ...update } }]);
    const existing = await request(sync + '/snapshot');
    expect(existing.entities[type]).toContainEqual(expect.objectContaining({ id, ...create, ...update }));

    const removed = await mutate({ ...initial, client_mutation_id: 'delete', base_version: 2, op: 'delete', payload: {} });
    expect(removed.results).toMatchObject([{ status: 'applied', version: 3, change: { deleted_at: expect.any(String) } }]);
    const after = await request(sync + '/snapshot');
    expect(after.entities[type]).not.toContainEqual(expect.objectContaining({ id }));

    const page = await request(`${sync}/pull?since_seq=${cursor}&limit=2`);
    expect(page).toMatchObject({
      latest_seq: cursor + 2, has_more: true,
      changes: [{ entity_type: type, entity_id: id, op: 'upsert' }, { entity_type: type, entity_id: id, op: 'upsert' }],
    });
    const tail = await request(`${sync}/pull?since_seq=${page.latest_seq}`);
    expect(tail).toMatchObject({ has_more: false, changes: [{ entity_id: id, op: 'delete', version: 3 }] });
    const raw = JSON.parse(localStorage.getItem(demoStorageKey)!);
    expect(raw).toMatchObject({ mutated: true, latestSeq: cursor + 3 });
  });

  it('supports batches and preference, profile and theme updates', async () => {
    const batch = await mutate(
      { client_mutation_id: 'list', entity_type: 'projects', entity_id: 'launch', op: 'upsert', payload: { name: 'Launch' } },
      { client_mutation_id: 'task', entity_type: 'tasks', entity_id: 'draft', op: 'upsert', payload: { title: 'Draft', project_id: 'launch' } },
    );
    expect(batch.results.map((result: { status: string }) => result.status)).toEqual(['applied', 'applied']);
    const preferences = '/api/v1/preferences';
    const draft = { theme: 'dark', language: 'zh-CN', language_updated_at: day.toISOString() };
    await request(preferences, 'PATCH', { prefs_json: draft });
    expect(await request(preferences)).toMatchObject({ prefs_json: draft });
    expect(await request('/api/v1/me', 'PATCH', { nickname: 'Demo Editor' })).toMatchObject({ nickname: 'Demo Editor' });
    const theme = { updated_at: day.toISOString(), custom_theme: { light: {}, dark: { accent: '#123456' } } };
    expect(await request('/api/v1/auth/theme', 'PUT', theme)).toEqual(theme);
    expect(await request('/api/v1/auth/theme')).toEqual(theme);
    expect(await request('/api/v1/auth/refresh', 'POST', { refresh_token: demoTokens.refreshToken })).toMatchObject({
      access_token: demoTokens.accessToken, user: { id: demoTokens.userId },
    });
    expect(setDemoLanguage('zh-CN')).toBe(false);
    expect(await request(preferences)).toMatchObject({ prefs_json: draft });
  });

  it('rehydrates localStorage and replaces the seed and cache generation on reset', async () => {
    const original = readDemoState().cacheGeneration;
    await mutate({ client_mutation_id: 'local', entity_type: 'project', entity_id: 'local', op: 'upsert', payload: { name: 'Local edit' } });
    const previous = JSON.parse(localStorage.getItem(demoStorageKey)!);
    const restored = { ...previous, latestSeq: 1234 };
    localStorage.setItem(demoStorageKey, JSON.stringify(restored));
    expect(readDemoState().latestSeq).toBe(1234);
    expect(initializeDemoState('zh-CN', new Date(2026, 6, 8)).cacheGeneration).toBe(original);
    const reset = resetDemoState('zh-CN', day);
    expect(reset).toMatchObject({ seedLocale: 'zh-CN', seedDay: '2026-07-07', mutated: false });
    expect(reset.cacheGeneration).not.toBe(original);
    expect(await request(sync + '/snapshot')).toMatchObject({ latest_seq: reset.latestSeq });
    expect(reset.entities.project).not.toContainEqual(expect.objectContaining({ id: 'local' }));
    expect(initializeDemoState('zh-CN', new Date(2026, 6, 8))).toMatchObject({ seedDay: '2026-07-08', mutated: false });
  });

  it('re-seeds a pristine workspace in the entry language but preserves edited data', async () => {
    const projectNames = () => readDemoState().entities.project.map((row) => row.name);
    resetDemoState('zh-CN', day);
    expect(projectNames()).toContain('工作室');

    // Visiting / after /zh/ with untouched data shows English sample data.
    const english = initializeDemoState('en-US', day);
    expect(english).toMatchObject({ seedLocale: 'en-US', mutated: false });
    expect(projectNames()).toContain('Studio');
    // Same entry and day keeps the same workspace.
    expect(initializeDemoState('en-US', day).cacheGeneration).toBe(english.cacheGeneration);

    // Language preference writes alone do not count as edits.
    await request('/api/v1/preferences', 'PATCH', { prefs_json: { language: 'en-US', language_updated_at: day.toISOString() } });
    expect(initializeDemoState('zh-CN', day)).toMatchObject({ seedLocale: 'zh-CN', mutated: false });

    await mutate({ client_mutation_id: 'mine', entity_type: 'project', entity_id: 'mine', op: 'upsert', payload: { name: 'My edit' } });
    const edited = readDemoState().cacheGeneration;
    expect(initializeDemoState('en-US', day)).toMatchObject({ cacheGeneration: edited, seedLocale: 'zh-CN', mutated: true });
    expect(projectNames()).toEqual(expect.arrayContaining(['工作室', 'My edit']));
  });

  it('persists and downloads attachment data without a network request', async () => {
    const task = readDemoState().entities.task[0]!;
    const form = new FormData();
    form.set('task_id', task.id);
    form.set('file', new Blob(['A local attachment.'], { type: 'text/plain' }), 'review.txt');
    const upload = await demoFetch('/files/upload', { method: 'POST', body: form });
    expect(upload.status).toBe(200);
    const file = await upload.json();
    expect(file).toMatchObject({ filename: 'review.txt', mime_type: 'text/plain', size_bytes: 19, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const downloaded = await demoFetch(`/files/${file.id}`);
    expect(await downloaded.text()).toBe('A local attachment.');
    const snapshot = await request(sync + '/snapshot');
    expect(snapshot.entities.attachment).toContainEqual(expect.objectContaining({ id: file.id, task_id: task.id }));
    resetDemoState('en-US', day);
    expect((await demoFetch(`/files/${file.id}`)).status).toBe(404);
  });

  it('round-trips versioned calendar changes through the existing Dexie outbox', async () => {
    vi.stubGlobal('removeEventListener', () => undefined);
    const api = new ApiClient({ baseUrl: 'http://localhost', tokens: demoTokens, fetch: demoFetch });
    const database = new DailyOSDB(`DemoApiTest:${crypto.randomUUID()}`);
    const syncEngine = new SyncEngine({ api, db: database });
    try {
      await syncEngine.refreshSnapshot();
      const task = (await database.tasks.toArray()).find((row) => row.startAt)!;
      expect(task.tagIds).toEqual(expect.any(Array));
      const reschedule = { startAt: '2026-07-07T15:00:00.000Z', endAt: '2026-07-07T16:00:00.000Z' };
      await syncEngine.enqueueMutation({ entityType: 'task', entityId: task.id, op: 'upsert', payload: reschedule });
      await syncEngine.pushOutbox();
      await syncEngine.pullDelta();
      expect(await database.outbox.count()).toBe(0);
      expect(await database.tasks.get(task.id)).toMatchObject({ ...reschedule, version: task.version + 1 });
      expect(readDemoState().entities.task.find((row) => row.id === task.id)).toMatchObject(reschedule);
    } finally {
      syncEngine.stop();
      await database.delete();
    }
  });
});
