import { APP_VERSION } from '../lib/appUpdater';
import { isLanguagePreference } from '../i18n/types';
import { decodeEntity, domainEntityTypes, encodeEntity, wireEntityTypes } from '../storage/syncWire';
import type { Attachment, SyncChange, SyncEntities, SyncEntityType, UserPreferences } from '../types/domain';
import { DEMO_EMAIL, DEMO_USER_ID } from './demoSeed';
import { putDemoEntity, readDemoState, recordDemoChange, saveDemoState, type DemoPushResult, type DemoState } from './demoStore';

const sessionId = 'dailyos-demo-browser';
const accessToken = `demo.${btoa(JSON.stringify({ sub: DEMO_USER_ID, sid: sessionId }))}.local`;
export const demoTokens = { accessToken, refreshToken: 'demo-browser-session', userId: DEMO_USER_ID };

const maxFileStorage = 2 * 1024 * 1024;
const activeFocus = ['running', 'paused'];

type JsonRecord = Record<string, unknown>;
type Mutation = {
  client_mutation_id: string;
  entity_type: string;
  entity_id: string;
  base_version?: number | null;
  op: 'upsert' | 'delete';
  payload?: unknown;
};

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function failure(status: number, detail: string): Response {
  return json({ detail }, status);
}

const empty = () => new Response(null, { status: 204 });

function wireChange(change: SyncChange & { seq?: number; createdAt?: string }): unknown {
  const { entityType, ...fields } = change;
  const version = change.op === 'upsert' ? change.payload.version : change.version;
  return { ...asRecord(encodeEntity({ ...fields, version })), entity_type: wireEntityTypes[entityType] ?? entityType };
}

function snapshot(state: DemoState): Response {
  const entities = Object.entries(state.entities).map(([type, rows]) => [
    wireEntityTypes[type] ?? type, rows.filter((row) => !row.deletedAt).map(encodeEntity),
  ]);
  return json({ entities: Object.fromEntries(entities), latest_seq: state.latestSeq });
}

function pull(state: DemoState, url: URL): Response {
  const since = Number(url.searchParams.get('since_seq') ?? 0);
  const limit = Number(url.searchParams.get('limit') ?? 200);
  if (!Number.isSafeInteger(since) || since < 0 || !Number.isInteger(limit) || limit < 1 || limit > 1000) {
    return failure(422, 'Invalid sync page');
  }
  const floor = (state.changes[0]?.seq ?? 1) - 1;
  if (since < floor || since > state.latestSeq) return failure(410, 'resync_required');
  const pending = state.changes.filter((change) => change.seq > since);
  const page = pending.slice(0, limit);
  return json({ changes: page.map(wireChange), latest_seq: page.at(-1)?.seq ?? since, has_more: pending.length > limit });
}

function applyMutation(state: DemoState, mutation: Mutation): DemoPushResult {
  const { client_mutation_id, entity_type, entity_id, op, base_version } = mutation;
  const result = { client_mutation_id };
  const prior = Object.hasOwn(state.results, client_mutation_id) ? state.results[client_mutation_id] : undefined;
  if (prior) return prior.status === 'applied' ? { ...prior, status: 'duplicate' } : prior;

  const name = entity_type.replace(/s$/, '');
  const entityType = (domainEntityTypes[name] ?? name) as SyncEntityType;
  if (!Object.hasOwn(state.entities, entityType)) return { ...result, status: 'invalid_entity' };
  if (op !== 'upsert' && op !== 'delete') return { ...result, status: 'invalid_op' };

  const current = state.entities[entityType].find((row) => row.id === entity_id);
  if (!current && op === 'delete') return { ...result, status: 'not_found' };
  if (!current && base_version) return { ...result, status: 'conflict', reason: 'missing' };
  const { restore, ...patch } = asRecord(decodeEntity(mutation.payload));
  if (current?.deletedAt && (restore !== true || op === 'delete')) {
    return { ...result, status: 'conflict', reason: 'deleted', version: current.version };
  }

  const now = new Date().toISOString();
  const row = {
    ...current, ...patch, id: entity_id, userId: DEMO_USER_ID, version: (current?.version ?? 0) + 1,
    createdAt: current?.createdAt ?? now, updatedAt: now, deletedAt: op === 'delete' ? now : null,
  } as SyncEntities[SyncEntityType];
  if (op === 'upsert' && entityType === 'task') {
    const task = row as SyncEntities['task'];
    task.completedAt = task.status === 'completed' ? task.completedAt ?? now : null;
  }
  if (op === 'upsert' && entityType === 'focusSession' && activeFocus.includes((row as SyncEntities['focusSession']).status) &&
      state.entities.focusSession.some((session) => !session.deletedAt && session.id !== entity_id && activeFocus.includes(session.status))) {
    return { ...result, status: 'conflict', reason: 'focus_already_active' };
  }
  if (op === 'upsert' && entityType === 'habitCheckin') {
    const { habitId, checkinDate } = row as SyncEntities['habitCheckin'];
    if (state.entities.habitCheckin.some((log) => !log.deletedAt && log.id !== entity_id &&
        log.habitId === habitId && log.checkinDate === checkinDate)) {
      return { ...result, status: 'conflict', reason: 'habit_already_checked_in' };
    }
  }
  putDemoEntity(state, entityType, row);
  if (entityType === 'attachment' && op === 'delete') delete state.files[entity_id];
  state.mutated = true;
  const change = recordDemoChange(state, op === 'delete'
    ? { entityType, entityId: entity_id, op, version: row.version, deletedAt: now }
    : { entityType, entityId: entity_id, op, payload: row } as SyncChange, now);
  return { ...result, status: 'applied', seq: change.seq, version: row.version, entity: encodeEntity(row), change: wireChange(change) };
}

function push(state: DemoState, body: JsonRecord): Response {
  if (!Array.isArray(body.mutations)) return failure(422, 'Expected sync mutations');
  const mutations = body.mutations as Mutation[];
  if (mutations.some((mutation) => !mutation || typeof mutation.client_mutation_id !== 'string' ||
      typeof mutation.entity_type !== 'string' || typeof mutation.entity_id !== 'string')) {
    return failure(422, 'Invalid sync mutation');
  }
  const results = mutations.map((mutation) => {
    const result = applyMutation(state, mutation);
    if (result.status !== 'duplicate') {
      Object.defineProperty(state.results, mutation.client_mutation_id, { value: result, enumerable: true, configurable: true, writable: true });
    }
    return result;
  });
  const known = Object.keys(state.results);
  for (const id of known.slice(0, Math.max(0, known.length - 512))) delete state.results[id];
  saveDemoState(state);
  return json({ results });
}

function projectedPreferences(preference: UserPreferences | undefined) {
  if (!preference) return { prefs_json: {}, version: 0 };
  const { id, userId, version, createdAt, updatedAt, deletedAt, ...prefs_json } = preference;
  return { prefs_json, version };
}

function preferencesRoute(state: DemoState, method: string, body: JsonRecord): Response {
  const current = state.entities.userPreferences[0];
  if (current && method === 'PATCH') {
    const { id, userId, version, createdAt, updatedAt, deletedAt, ...incoming } = asRecord(body.prefs_json ?? body);
    if ('language' in incoming && !isLanguagePreference(incoming.language)) return failure(422, 'Invalid language');
    const revision = incoming.language_updated_at;
    if (revision != null && (typeof revision !== 'string' || !Number.isFinite(Date.parse(revision)))) {
      return failure(422, 'Invalid language timestamp');
    }
    if (typeof revision === 'string' && typeof current.language_updated_at === 'string' &&
        Date.parse(revision) < Date.parse(current.language_updated_at)) {
      delete incoming.language;
      delete incoming.language_updated_at;
    }
    const fields = Object.keys(incoming);
    if (!fields.length) return json(projectedPreferences(current));
    const next = { ...current, ...incoming, version: current.version + 1, updatedAt: new Date().toISOString() };
    putDemoEntity(state, 'userPreferences', next);
    state.mutated ||= fields.some((field) => field !== 'language' && field !== 'language_updated_at');
    saveDemoState(state);
  }
  return json(projectedPreferences(state.entities.userPreferences[0]));
}

function profileRoute(state: DemoState, method: string, body: JsonRecord): Response {
  const current = state.entities.userProfile[0];
  if (!current) return failure(404, 'Profile not found');
  if (method === 'GET') return json({ ...asRecord(encodeEntity(current)), email: DEMO_EMAIL, is_admin: false });
  const { nickname = current.nickname, bio = current.bio, avatar_file_id = current.avatarFileId } = body;
  if (typeof avatar_file_id === 'string' && !state.files[avatar_file_id]) return failure(404, 'File not found');
  if (![nickname, bio, avatar_file_id].every((value) => typeof value === 'string' || value === null)) {
    return failure(422, 'Invalid profile');
  }
  const now = new Date().toISOString();
  const next = {
    ...current, nickname: nickname as string | null, bio: bio as string | null,
    avatarFileId: avatar_file_id as string | null, version: current.version + 1, updatedAt: now,
  };
  putDemoEntity(state, 'userProfile', next);
  recordDemoChange(state, { entityType: 'userProfile', entityId: next.id, op: 'upsert', payload: next }, now);
  state.mutated = true;
  saveDemoState(state);
  return profileRoute(state, 'GET', {});
}

function authRoute(state: DemoState, path: string, method: string, body: JsonRecord): Response {
  if (method === 'GET' && ['/config', '/captcha/config'].includes(path)) {
    return json({ auth_mode: 'password', allow_signup: false, signup_mode: 'closed', needs_setup: false, announcements: [], provider: 'none', site_key: '', version: APP_VERSION });
  }
  if (method === 'POST' && ['/login', '/verify-code', '/refresh'].includes(path)) {
    const profile = state.entities.userProfile[0];
    return json({
      access_token: demoTokens.accessToken, refresh_token: demoTokens.refreshToken,
      token_type: 'bearer', expires_in: 900, session_id: sessionId,
      user: { id: DEMO_USER_ID, phone: '', nickname: profile?.nickname ?? null, username: null, email: DEMO_EMAIL, is_admin: false, is_active: true },
    });
  }
  if (method === 'GET' && path === '/me') {
    const profile = state.entities.userProfile[0];
    return json({ id: DEMO_USER_ID, phone: null, nickname: profile?.nickname ?? null, username: null, email: DEMO_EMAIL, is_admin: false, is_active: true });
  }
  if (method === 'POST' && ['/signup', '/register'].includes(path)) return failure(403, 'Account signup is disabled');
  if (method === 'POST' && ['/sms/send', '/request-code', '/send-code'].includes(path)) return failure(403, 'SMS login is disabled');
  if (method === 'GET' && path === '/sessions') {
    return json([{
      id: sessionId, device_name: 'DailyOS Demo', platform: 'web', last_ip: null,
      created_at: state.createdAt, last_active_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    }]);
  }
  if (method === 'POST' && path === '/sessions/revoke-others') return json({ revoked_count: 0 });
  if (method === 'DELETE' && path === '/sessions/' + sessionId) return empty();
  if (path === '/theme' && ['GET', 'PUT'].includes(method)) {
    if (method === 'PUT') {
      const timestamp = body.updated_at;
      if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp))) return failure(422, 'Invalid theme timestamp');
      if (!state.theme.updated_at || Date.parse(timestamp) > Date.parse(state.theme.updated_at)) {
        state.theme = { custom_theme: body.custom_theme ?? null, updated_at: timestamp };
        state.mutated = true;
        saveDemoState(state);
      }
    }
    return json(state.theme);
  }
  if (method === 'GET' && path === '/pats') return json(state.pats.filter((item) => !item.revoked_at));
  if (method === 'POST' && path === '/pats') {
    const { name, scopes, expires_at } = body;
    if (typeof name !== 'string' || !name.trim() || !Array.isArray(scopes) || !scopes.length ||
        scopes.some((scope) => scope !== 'read' && scope !== 'write')) return failure(422, 'Invalid token name or scope');
    const id = crypto.randomUUID();
    const pat = {
      id, key_prefix: id.slice(0, 8), name: name.trim(), scopes: [...new Set<string>(scopes)].sort(),
      created_at: new Date().toISOString(), expires_at: typeof expires_at === 'string' ? expires_at : null, revoked_at: null,
    };
    state.pats.push(pat);
    state.mutated = true;
    saveDemoState(state);
    return json({ ...pat, token: `demo_${id}` }, 201);
  }
  if (method === 'DELETE' && path.startsWith('/pats/')) {
    const pat = state.pats.find((item) => item.id === path.slice('/pats/'.length));
    if (!pat) return failure(404, 'PAT not found');
    pat.revoked_at = new Date().toISOString();
    saveDemoState(state);
    return empty();
  }
  return failure(404, 'Demo auth route not found');
}

function fileAsBase64(bytes: Uint8Array): string {
  let raw = '';
  for (let offset = 0; offset < bytes.length; offset += 16_384) {
    raw += String.fromCharCode(...bytes.subarray(offset, offset + 16_384));
  }
  return btoa(raw);
}

function currentGeneration(generation: string, signal: AbortSignal): DemoState {
  signal.throwIfAborted();
  const current = readDemoState();
  if (current.cacheGeneration !== generation) throw new DOMException('The demo workspace was reset', 'AbortError');
  return current;
}

async function upload(request: Request, generation: string, avatar: boolean): Promise<Response> {
  let form: FormData;
  try { form = await request.formData(); } catch { return failure(422, 'Expected multipart data'); }
  const file = form.get('file');
  const taskId = form.get('task_id');
  if (!file || typeof file === 'string' || (taskId !== null && typeof taskId !== 'string')) {
    return failure(422, 'Invalid file');
  }
  if (file.size > maxFileStorage) return failure(413, 'Demo attachment storage is limited to 2 MB');
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const state = currentGeneration(generation, request.signal);
  const used = state.entities.attachment.reduce((sum, asset) => sum + (asset.deletedAt ? 0 : asset.sizeBytes), 0);
  if (used + file.size > maxFileStorage) return failure(413, 'Demo attachment storage is limited to 2 MB');
  if (!avatar && taskId && !state.entities.task.some((task) => task.id === taskId && !task.deletedAt)) return failure(404, 'Task not found');
  const now = new Date().toISOString();
  const attachment: Attachment = {
    id: crypto.randomUUID(), userId: DEMO_USER_ID, taskId: avatar ? null : taskId,
    filename: file.name, sizeBytes: file.size, mimeType: file.type || 'application/octet-stream',
    sha256: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''),
    createdAt: now, updatedAt: now, deletedAt: null, version: 1,
  };
  const fileData = fileAsBase64(new Uint8Array(buffer));
  const next = structuredClone(state);
  next.mutated = true;
  next.files[attachment.id] = fileData;
  putDemoEntity(next, 'attachment', attachment);
  recordDemoChange(next, { entityType: 'attachment', entityId: attachment.id, op: 'upsert', payload: attachment }, now);
  if (!saveDemoState(next)) {
    saveDemoState(state);
    return failure(413, 'Demo attachment storage is full');
  }
  if (avatar) {
    const response = profileRoute(next, 'PATCH', { avatar_file_id: attachment.id });
    return response.ok ? json({ avatar_file_id: attachment.id }) : response;
  }
  const { id, filename, mimeType, sizeBytes, sha256 } = attachment;
  return json({ id, filename, mime_type: mimeType, size_bytes: sizeBytes, sha256 });
}

function download(state: DemoState, id: string): Response {
  const attachment = state.entities.attachment.find((row) => row.id === id && !row.deletedAt);
  const data = state.files[id];
  if (!attachment || data === undefined) return failure(404, 'File not found');
  const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  return new Response(bytes, { headers: { 'Content-Type': attachment.mimeType, 'Cache-Control': 'private, no-cache' } });
}

export const demoFetch: typeof globalThis.fetch = async (input, init) => {
  const request = new Request(typeof input === 'string' ? new URL(input, globalThis.location?.href ?? 'http://localhost') : input, init);
  const url = new URL(request.url);
  const { pathname: path } = url;
  const { method, signal } = request;
  signal.throwIfAborted();
  const generation = readDemoState().cacheGeneration;
  if (method === 'POST' && ['/files/upload', '/api/v1/me/avatar'].includes(path)) {
    return upload(request, generation, path.endsWith('/avatar'));
  }
  let body: JsonRecord = {};
  // Request.body is undefined before Chrome 105, so decide from the method and read the text instead.
  if (method !== 'GET' && method !== 'HEAD') {
    try { const text = await request.text(); if (text) body = asRecord(JSON.parse(text)); } catch { return failure(422, 'Expected JSON data'); }
  }
  const state = currentGeneration(generation, signal);
  if (method === 'GET' && path === '/api/v1/sync/snapshot') return snapshot(state);
  if (method === 'GET' && path === '/api/v1/sync/pull') return pull(state, url);
  if (method === 'POST' && path === '/api/v1/sync/push') return push(state, body);
  if (method === 'GET' && ['/healthz', '/api/v1/healthz'].includes(path)) return json({ status: 'ok', version: APP_VERSION });
  if (method === 'GET' && path === '/api/v1/releases/latest') return empty();
  if (method === 'GET' && path === '/api/v1/announcements/active') return json([]);
  if (path === '/api/v1/preferences' && ['GET', 'PATCH'].includes(method)) return preferencesRoute(state, method, body);
  if (path === '/api/v1/me' && ['GET', 'PATCH'].includes(method)) return profileRoute(state, method, body);
  if (path.startsWith('/api/v1/auth/')) return authRoute(state, path.slice('/api/v1/auth'.length), method, body);
  if (method === 'GET' && path.startsWith('/files/')) return download(state, decodeURIComponent(path.slice('/files/'.length)));
  return failure(404, 'Demo API route not found');
};
