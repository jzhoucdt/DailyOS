import { ApiError, apiClient, type ApiClient } from '../lib/apiClient';
import { clearNativeSession, enqueueNativeOutboxFlush, isAndroidCapacitor } from '../native/androidBridge';
import type {
  SyncChange, SyncEntities, SyncEntityType, SyncPullResponse, VersionedEntity,
} from '../types/domain';
import { db, type DailyOSDB, type OutboxEntry } from './db';
import { WebSocketClient, type SyncSocketEvent } from './webSocketClient';

export { WebSocketClient, type SyncSocketEvent } from './webSocketClient';

type MutationInput<T extends SyncEntityType> = {
  clientMutationId?: string;
  entityType: T;
  entityId: string;
  baseVersion?: number | null;
} & ({ op: 'upsert'; payload: Partial<SyncEntities[T]> } | { op: 'delete'; payload?: null });

interface PushResult {
  clientMutationId: string;
  status: 'applied' | 'duplicate' | 'conflict' | 'rejected' | 'retry';
  version?: number;
  change?: SyncChange;
  entity?: Record<string, unknown>;
  canonicalEntityId?: string;
  error?: string;
  reason?: string;
}

interface SyncEngineOptions {
  workspace?: string;
  db?: DailyOSDB;
  api?: ApiClient;
  debounceMs?: number;
  onEvent?: (event: SyncSocketEvent) => void;
  onError?: (error: unknown) => void;
}

const syncPath = '/api/v1/sync';
const batchSize = 50;

function entityKey(value: { entityType: SyncEntityType; entityId: string }): string {
  return JSON.stringify([value.entityType, value.entityId]);
}

function hasTagName(name: unknown): name is string {
  return typeof name === 'string' && name.trim().length > 0;
}

function isDirtyTagUpsert(entry: OutboxEntry): boolean {
  const payload = entry.payload as Partial<SyncEntities['tag']> | null;
  return entry.entityType === 'tag' && entry.op === 'upsert' && !hasTagName(payload?.name);
}

function isVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function changeVersion(change: SyncChange): number {
  return change.op === 'upsert' ? change.payload.version : change.version;
}

function latestChange(first?: SyncChange, second?: SyncChange): SyncChange | undefined {
  if (!first) return second;
  return second && changeVersion(second) >= changeVersion(first) ? second : first;
}

function isResyncRequired(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 410) return false;
  const body = error.body as { code?: string; detail?: string | { code?: string } } | undefined;
  return body?.code === 'resync_required' || body?.detail === 'resync_required' ||
    (typeof body?.detail === 'object' && body.detail?.code === 'resync_required');
}

function isRetryable(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status >= 500 || [408, 425, 429].includes(error.status);
}

const wireFields: Record<string, string> = {
  tagIds: 'tag_ids_json', reminderOffsets: 'reminder_offsets_json', rrule: 'rrule_json',
  query: 'query_json', frequency: 'frequency_json', isAllDay: 'is_all_day',
  isCompleted: 'is_completed', habitId: 'habit_id', checkinDate: 'checkin_date',
  taskId: 'task_id', userId: 'user_id', projectId: 'project_id', parentId: 'parent_id',
  colorHex: 'color_hex', sortOrder: 'sort_order', deletedAt: 'deleted_at',
  createdAt: 'created_at', updatedAt: 'updated_at', completedAt: 'completed_at',
  startAt: 'start_at', endAt: 'end_at', dueAt: 'due_at', isFolder: 'is_folder',
  targetCount: 'target_count', reminderTime: 'reminder_time', archivedAt: 'archived_at',
  actualSeconds: 'actual_seconds', plannedMinutes: 'planned_minutes',
  startedAt: 'started_at', endedAt: 'ended_at', mimeType: 'mime_type',
  sizeBytes: 'size_bytes', avatarFileId: 'avatar_file_id', phoneE164: 'phone_e164',
};
const domainFields = Object.fromEntries(Object.entries(wireFields).map(([domain, wire]) => [wire, domain]));
const wireEntityTypes: Record<string, string> = {
  taskComment: 'task_comment', habitCheckin: 'habit_checkin', focusSession: 'focus_session',
  smartFilter: 'smart_filter', userPreferences: 'user_preference', userProfile: 'user_profile',
};
const domainEntityTypes = Object.fromEntries(Object.entries(wireEntityTypes).map(([domain, wire]) => [wire, domain]));

function convertFields(value: unknown, fields: Record<string, string>, fallback: (key: string) => string): unknown {
  if (Array.isArray(value)) return value.map((item) => convertFields(item, fields, fallback));
  if (typeof value !== 'object' || value === null || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    fields[key] ?? fallback(key), key === 'entity_type' && typeof item === 'string' ? domainEntityTypes[item] ?? item : convertFields(item, fields, fallback),
  ]));
}

function encodeEntity(value: unknown): unknown {
  return convertFields(value, wireFields, (key) => key.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase()));
}

function decodeEntity(value: unknown): unknown {
  return convertFields(value, domainFields, (key) => key.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase()));
}

function toWireMutation({ clientMutationId, entityType, entityId, op, baseVersion, payload, createdAt }: OutboxEntry) {
  return {
    client_mutation_id: clientMutationId,
    entity_type: wireEntityTypes[entityType] ?? entityType,
    entity_id: entityId,
    op,
    base_version: baseVersion,
    payload: payload ? encodeEntity(payload) : op === 'delete' ? {} : null,
    created_at: createdAt,
  };
}

let nativeWork: Promise<void> = Promise.resolve();

export class SyncEngine {
  private readonly db: DailyOSDB;
  private readonly workspace?: string;
  private readonly api: ApiClient;
  private readonly debounceMs: number;
  private readonly socket: WebSocketClient;
  private readonly onEvent?: SyncEngineOptions['onEvent'];
  private readonly onError?: SyncEngineOptions['onError'];
  private readonly eventListeners = new Set<(event: SyncSocketEvent) => void>();
  private readonly connectionListeners = new Set<(connected: boolean) => void>();
  private socketConnected = false;
  private work: Promise<unknown> = Promise.resolve();
  private pushFlight?: Promise<void>;
  private pullFlight?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private lifecycle?: AbortController;
  private retryCount = 0;
  private backgroundRun?: Promise<void>;
  private runAgain = false;
  private periodicSync?: ReturnType<typeof setInterval>;
  private initialPull = false;

  constructor(options: SyncEngineOptions = {}) {
    this.db = options.db ?? db;
    this.workspace = options.workspace;
    this.api = options.api ?? apiClient;
    this.debounceMs = options.debounceMs ?? 30;
    this.onEvent = options.onEvent;
    this.onError = options.onError;
    this.socket = new WebSocketClient({
      api: this.api, onEvent: this.handleEvent,
      onConnectionChange: this.handleConnectionChange,
    });
  }

  /** Start after authentication and stop on sign-out. Explicit pushes and pulls are also available. */
  start(): void {
    if (this.lifecycle || !this.api.getAccessToken()) return;
    this.lifecycle = new AbortController();
    this.initialPull = true;
    globalThis.addEventListener('online', this.handleOnline);
    globalThis.addEventListener('offline', this.socket.stop);
    globalThis.addEventListener('focus', this.syncNow);
    globalThis.document?.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.periodicSync = setInterval(() => {
      if (globalThis.document?.visibilityState === 'visible' && this.api.getAccessToken()) this.syncNow();
    }, 30_000);
    void this.prepareAtStartup();
    if (navigator.onLine !== false) {
      this.socket.start();
    }
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.lifecycle?.abort();
    this.lifecycle = undefined;
    clearInterval(this.periodicSync);
    this.periodicSync = undefined;
    this.runAgain = false;
    this.retryCount = 0;
    globalThis.removeEventListener('online', this.handleOnline);
    globalThis.removeEventListener('offline', this.socket.stop);
    globalThis.removeEventListener('focus', this.syncNow);
    globalThis.document?.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.socket.stop();
  }

  syncNativeOutbox(): Promise<void> {
    if (!isAndroidCapacitor()) return Promise.resolve();
    const workspace = this.workspace ?? this.api.getWorkspaceKey();
    const operation = nativeWork.then(async () => {
      if (workspace !== this.api.getWorkspaceKey()) return;
      const sessionId = this.api.getSessionId();
      const userId = this.api.getUserId();
      const accessToken = this.api.getAccessToken();
      const refreshToken = this.api.getRefreshToken();
      if (!sessionId || !userId || !accessToken || !refreshToken) {
        await clearNativeSession();
        return;
      }
      const entries = await this.db.outbox.filter((entry) => !isDirtyTagUpsert(entry)).toArray();
      const owned = await Promise.all(entries.map(async (entry) => {
        const entity = await this.db.entityTable(entry.entityType).get(entry.entityId);
        return entity && 'userId' in entity && entity.userId === userId;
      }));
      if (workspace !== this.api.getWorkspaceKey() || sessionId !== this.api.getSessionId()) return;
      await enqueueNativeOutboxFlush({
        baseUrl: this.api.resolveUrl('').href, accessToken, refreshToken, sessionId,
        mutations: entries.filter((_entry, index) => owned[index]).map((entry) => ({
          ...toWireMutation(entry), status: entry.status,
        })),
      });
    });
    nativeWork = operation.catch((error: unknown) => {
      console.error('DailyOS native outbox mirroring failed', error);
    });
    return nativeWork;
  }

  subscribeEvents(listener: (event: SyncSocketEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  subscribeSocketStatus(listener: (connected: boolean) => void): () => void {
    this.connectionListeners.add(listener);
    listener(this.socketConnected);
    return () => this.connectionListeners.delete(listener);
  }

  /** Inserts need complete business fields. Updates may send a patch. */
  async enqueueMutation<T extends SyncEntityType>(input: MutationInput<T>): Promise<string> {
    this.assertWorkspace();
    const table = this.db.entityTable(input.entityType);
    const clientMutationId = input.clientMutationId ?? crypto.randomUUID();
    await this.db.transaction('rw', table, this.db.outbox, async () => {
      const queued = await this.db.outbox.where('clientMutationId').equals(clientMutationId).first();
      if (queued) {
        if (entityKey(queued) !== entityKey(input) || queued.op !== input.op) {
          throw new Error('Mutation ID already belongs to another operation');
        }
        return;
      }
      const existing = await table.get(input.entityId);
      const { id: _id, version: _version, deletedAt: _deletedAt, ...fields } = input.payload ?? {} as Partial<VersionedEntity>;
      let payload: OutboxEntry['payload'] = input.op === 'upsert' ? fields : null;
      if (input.entityType === 'tag' && payload) {
        const existingName = existing && 'name' in existing ? existing.name : undefined;
        const name = 'name' in payload ? payload.name : existingName;
        if (!hasTagName(name)) throw new Error('Tag name is required');
        payload = { ...payload, name };
      }
      const createdAt = new Date().toISOString();
      const baseVersion = input.baseVersion === undefined ? (existing?.version || null) : input.baseVersion;

      if (input.op === 'upsert') {
        await table.put({
          ...existing, ...payload, id: input.entityId, version: existing?.version ?? 0, deletedAt: null,
          createdAt: existing?.createdAt ?? input.payload.createdAt ?? createdAt,
          updatedAt: createdAt,
        } as SyncEntities[T]);
      } else if (existing) {
        await table.put({ ...existing, deletedAt: createdAt, updatedAt: createdAt });
      }
      await this.db.outbox.add({
        clientMutationId, entityType: input.entityType, entityId: input.entityId, op: input.op,
        baseVersion, payload, createdAt, status: 'pending', retryCount: 0,
      });
    });
    await this.syncNativeOutbox();
    this.schedule(this.debounceMs);
    return clientMutationId;
  }

  pushOutbox(): Promise<void> {
    this.pushFlight ??= this.exclusive((signal) => this.flush(signal)).finally(() => { this.pushFlight = undefined; });
    return this.pushFlight;
  }

  pullDelta(): Promise<void> {
    this.pullFlight ??= this.exclusive((signal) => this.pull(signal)).finally(() => { this.pullFlight = undefined; });
    return this.pullFlight;
  }

  syncNow = (): void => {
    if (!this.lifecycle || !this.api.getAccessToken()) return;
    this.schedule(this.debounceMs);
  };

  refreshSnapshot(): Promise<void> {
    return this.exclusive((signal) => this.pullSnapshot(signal));
  }

  private async pullSnapshot(signal?: AbortSignal): Promise<void> {
    const snapshot = await this.api.request<{ entities: Record<string, unknown[]>; latest_seq?: number; last_seq?: number }>(
      `${syncPath}/snapshot`, { cache: 'no-store', signal },
    );
    if (!snapshot?.entities || typeof snapshot.entities !== 'object') throw new Error('Invalid sync snapshot');
    const latestSeq = snapshot.last_seq ?? snapshot.latest_seq ?? 0;
    if (!isVersion(latestSeq)) throw new Error('Invalid sync snapshot cursor');
    const changes: SyncChange[] = [];
    for (const [entityName, rows] of Object.entries(snapshot.entities)) {
      const type = entityName.replace(/s$/, '').replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase()) as SyncEntityType;
      if (!Object.hasOwn(this.db.entityTables, type) || !Array.isArray(rows)) continue;
      for (const row of rows) {
        const entity = decodeEntity(row) as VersionedEntity & { id?: string };
        if (typeof entity?.id === 'string' && isVersion(entity.version)) {
          changes.push({ entityType: type, entityId: entity.id, op: 'upsert', payload: entity as never });
        }
      }
    }
    signal?.throwIfAborted();
    await this.commitChanges({ lastSeq: latestSeq, changes }, true);
  }

  private assertWorkspace(): void {
    if (this.workspace !== undefined && this.workspace !== this.api.getWorkspaceKey()) {
      throw new DOMException('The active workspace changed', 'AbortError');
    }
  }

  private exclusive(action: (signal?: AbortSignal) => Promise<void>): Promise<void> {
    const signal = this.lifecycle?.signal;
    const run = () => {
      this.assertWorkspace();
      signal?.throwIfAborted();
      return action(signal);
    };
    const operation = this.work.then(() => navigator.locks
      ? navigator.locks.request(`dailyos-sync:${this.db.name}`, { signal }, run)
      : run());
    this.work = operation.catch(() => undefined);
    return operation;
  }

  private async flush(signal?: AbortSignal): Promise<void> {
    await this.purgeDirtyTags();
    if (await this.purgeLegacyOutbox()) await this.pull(signal);
    for (;;) {
      // A successor needs the server version of its predecessor before its first send.
      const heads = new Map<string, OutboxEntry>();
      await this.db.outbox.each((entry) => {
        const key = entityKey(entry);
        if (!heads.has(key)) heads.set(key, entry);
      });
      const batch = [...heads.values()].filter((entry) => entry.status === 'pending').slice(0, batchSize);
      if (batch.length === 0) return;

      let results: PushResult[];
      try {
        const mutations = batch.map(toWireMutation);
        const response = await this.api.request<{ results: PushResult[] }>(`${syncPath}/push`, {
          method: 'POST', json: { mutations }, signal, cache: 'no-store',
        });
        if (!Array.isArray(response?.results)) throw new Error('Sync push response must include results');
        results = response.results.map((result) => {
          const decoded = decodeEntity(result) as PushResult & { entity?: Record<string, unknown> };
          if (decoded.change || !decoded.entity || typeof decoded.entity.id !== 'string') return decoded;
          const entityType = batch.find((entry) => entry.clientMutationId === decoded.clientMutationId)?.entityType;
          return entityType ? {
            ...decoded, change: {
              entityType, entityId: decoded.entity.id, op: 'upsert', payload: decoded.entity as never,
            } as SyncChange,
          } : decoded;
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409 && Array.isArray((error.body as { results?: unknown } | null)?.results)) {
          results = (error.body as { results: PushResult[] }).results.map((result) => {
            const decoded = decodeEntity(result) as PushResult & { entity?: Record<string, unknown> };
            if (decoded.change || !decoded.entity || typeof decoded.entity.id !== 'string') return decoded;
            const entityType = batch.find((entry) => entry.clientMutationId === decoded.clientMutationId)?.entityType;
            return entityType ? {
              ...decoded, change: {
                entityType, entityId: decoded.entity.id, op: 'upsert', payload: decoded.entity as never,
              } as SyncChange,
            } : decoded;
          });
        } else {
          if (!signal?.aborted) await this.recordRetries(batch);
          throw error;
        }
      }

      signal?.throwIfAborted();
      const byId = new Map(results.map((result) => [result.clientMutationId, result]));
      let incomplete = false;
      await this.db.transaction('rw', [this.db.syncMeta, this.db.outbox, ...Object.values(this.db.entityTables)], async () => {
        for (const sent of batch) {
          const entry = await this.db.outbox.get(sent.queueId!);
          if (!entry || entry.status !== 'pending') continue;
          const result = byId.get(entry.clientMutationId);
          if (result?.change) this.validateChange(result.change,
            entry.entityType === 'tag' && result.change.entityId !== entry.entityId ? undefined : entry);
          if (result?.status === 'applied' || result?.status === 'duplicate') {
            const version = result.version ?? (result.change && changeVersion(result.change));
            if (isVersion(version)) {
              await this.acknowledge(entry, version, result.change);
              continue;
            }
          } else if (result?.status === 'rejected') {
            const authoritative = latestChange(entry.remoteChange, result.change);
            if (authoritative) await this.acknowledge(entry, changeVersion(authoritative), authoritative);
            else {
              await this.db.outbox.delete(entry.queueId!);
              // Replay server changes on the next pull to reconcile the optimistic edit.
              await this.db.syncMeta.put({ id: 'sync', lastSeq: 0 });
            }
            continue;
          } else if (result && (result.status === 'conflict' ||
              ['invalid_entity', 'invalid_op', 'not_found', 'mutation_id_conflict'].includes(result.status))) {
            if (result.status === 'conflict' && ['focus_already_active', 'habit_already_checked_in'].includes(result.reason ?? '')) {
              const table = this.db.entityTable(entry.entityType);
              const local = await table.get(entry.entityId);
              if (local?.version === 0) {
                await table.delete(entry.entityId);
                await this.db.outbox.where('[entityType+entityId]').equals([entry.entityType, entry.entityId]).delete();
                this.syncNow();
                continue;
              }
            }
            await this.db.outbox.update(entry.queueId!, {
              status: result.status === 'conflict' ? 'conflict' : 'failed',
              conflictVersion: result.version ?? (result.change && changeVersion(result.change)),
              remoteChange: latestChange(entry.remoteChange, result.change),
              error: result.error,
            });
            continue;
          }
          incomplete = true;
          await this.db.outbox.update(entry.queueId!, { retryCount: entry.retryCount + 1 });
        }
      });
      if (incomplete) throw new Error('Sync push did not acknowledge every mutation');
    }
  }

  private async recordRetries(entries: OutboxEntry[]): Promise<void> {
    await this.db.transaction('rw', this.db.outbox, async () => {
      for (const sent of entries) {
        const current = await this.db.outbox.get(sent.queueId!);
        if (current?.status === 'pending') {
          await this.db.outbox.update(sent.queueId!, { retryCount: current.retryCount + 1 });
        }
      }
    });
  }

  private async acknowledge(entry: OutboxEntry, version: number, change?: SyncChange): Promise<void> {
    await this.db.outbox.delete(entry.queueId!);
    const next = await this.db.outbox.where('[entityType+entityId]').equals([entry.entityType, entry.entityId]).first();
    const table = this.db.entityTable(entry.entityType);
    // A pull may have already seen a version newer than the replayed acknowledgement.
    const authoritative = latestChange(entry.remoteChange, change);
    const canonicalId = entry.entityType === 'tag' && authoritative?.op === 'upsert'
      ? authoritative.payload.id : entry.entityId;
    if (canonicalId !== entry.entityId && authoritative?.op === 'upsert') {
      await this.db.tags.delete(entry.entityId);
      await this.db.tags.put(authoritative.payload as SyncEntities['tag']);
      const tasks = await this.db.tasks.toArray();
      for (const task of tasks) {
        if (!task.tagIds?.includes(entry.entityId)) continue;
        const tagIds = [...new Set(task.tagIds.map((id) => id === entry.entityId ? canonicalId : id))];
        await this.db.tasks.put({ ...task, tagIds });
      }
    } else if (authoritative && changeVersion(authoritative) >= version) {
      await this.applyChange(authoritative);
    }
    if (next) {
      await this.db.outbox.update(next.queueId!, { baseVersion: version, remoteChange: authoritative });
      const local = await table.get(entry.entityId);
      if (local && authoritative?.op === 'upsert' && canonicalId === entry.entityId) {
        // Preserve later optimistic patches over the acknowledged server entity.
        const successors = await this.db.outbox.where('[entityType+entityId]')
          .equals([entry.entityType, entry.entityId]).toArray();
        let optimistic = authoritative.payload as SyncEntities[typeof entry.entityType];
        for (const successor of successors) {
          if (successor.op === 'upsert' && successor.payload) {
            optimistic = { ...optimistic, ...successor.payload, version } as SyncEntities[typeof entry.entityType];
          } else if (successor.op === 'delete') {
            optimistic = { ...optimistic, deletedAt: successor.createdAt } as SyncEntities[typeof entry.entityType];
          }
        }
        await table.put(optimistic);
      } else if (local && local.version <= version) {
        await table.put({ ...local, version });
      }
    } else if (canonicalId === entry.entityId) {
      const local = await table.get(entry.entityId);
      if (local && local.version <= version && !authoritative) await table.put({ ...local, version });
    }
  }

  private async prepareAtStartup(): Promise<void> {
    try {
      await this.purgeDirtyTags();
      if (await this.purgeLegacyOutbox()) await this.pullDelta();
      if (this.lifecycle && navigator.onLine !== false) this.schedule(0);
    } catch (error) {
      this.onError?.(error);
      if (this.lifecycle && navigator.onLine !== false) this.schedule(0);
    }
  }

  private async purgeDirtyTags(): Promise<void> {
    await this.db.transaction('rw', this.db.tags, this.db.outbox, this.db.syncMeta, async () => {
      const entries = await this.db.outbox.filter(isDirtyTagUpsert).delete();
      const tags = await this.db.tags.filter((tag) => !hasTagName(tag.name)).delete();
      if (entries || tags) await this.db.syncMeta.put({ id: 'sync', lastSeq: 0 });
    });
  }

  private async purgeLegacyOutbox(): Promise<boolean> {
    let removed = false;
    await this.db.transaction('rw', this.db.outbox, this.db.syncMeta, async () => {
      const legacy = await this.db.outbox.filter((entry) => entry.status === 'conflict' || entry.status === 'failed').toArray();
      if (legacy.length === 0) return;
      removed = true;
      await this.db.outbox.bulkDelete(legacy.map((entry) => entry.queueId!));
      await this.db.syncMeta.put({ id: 'sync', lastSeq: 0 });
      this.initialPull = true;
    });
    return removed;
  }

  private async pull(signal?: AbortSignal): Promise<void> {
    const initialPull = this.initialPull;
    if (initialPull) await this.db.syncMeta.put({ id: 'sync', lastSeq: 0 });
    let lastSeq = initialPull ? 0 : (await this.db.syncMeta.get('sync'))?.lastSeq ?? 0;
    try {
      for (;;) {
        const page = await this.fetchPage(lastSeq, signal);
        signal?.throwIfAborted();
        await this.commitChanges(page, false);
        if (!page.hasMore) {
          if (initialPull) this.initialPull = false;
          return;
        }
        lastSeq = page.lastSeq;
      }
    } catch (error) {
      if (!isResyncRequired(error)) throw error;
      await this.pullSnapshot(signal);
      if (initialPull) this.initialPull = false;
      return;
    }
  }

  private async fetchPage(since: number, signal?: AbortSignal): Promise<SyncPullResponse> {
    const page = await this.api.request<SyncPullResponse & { last_seq?: number; latest_seq?: number; has_more?: boolean }>(
      `${syncPath}/pull?since_seq=${since}`, { signal, cache: 'no-store' },
    );
    const lastSeq = page?.lastSeq ?? page?.last_seq ?? page?.latest_seq;
    const hasMore = page?.hasMore ?? page?.has_more ?? false;
    if (!isVersion(lastSeq) || lastSeq < since || (hasMore && lastSeq === since) || !Array.isArray(page?.changes)) {
      throw new Error('Invalid sync pull cursor or changes');
    }
    const changes = page.changes.map((change) => decodeEntity(change) as SyncChange);
    for (const change of changes) this.validateChange(change);
    return { lastSeq, hasMore, changes };
  }

  private validateChange(change: SyncChange, expected?: OutboxEntry): void {
    if (!change || !Object.hasOwn(this.db.entityTables, change.entityType) || typeof change.entityId !== 'string' ||
        (expected && entityKey(change) !== entityKey(expected))) throw new Error('Invalid sync entity');
    if (change.op === 'upsert' && change.payload?.id === change.entityId && isVersion(change.payload.version)) return;
    if (change.op === 'delete' && isVersion(change.version) && typeof change.deletedAt === 'string') return;
    throw new Error('Invalid sync change');
  }

  private async commitChanges(page: SyncPullResponse, snapshot: boolean): Promise<void> {
    await this.db.transaction('rw', [this.db.syncMeta, this.db.outbox, ...Object.values(this.db.entityTables)], async () => {
      if (!snapshot && ((await this.db.syncMeta.get('sync'))?.lastSeq ?? 0) > page.lastSeq) return;
      const pending = new Map<string, OutboxEntry>();
      await this.db.outbox.each((entry) => {
        if (entry.status !== 'pending') return;
        const key = entityKey(entry);
        if (!pending.has(key)) pending.set(key, entry);
      });
      if (snapshot) {
        for (const entityType of Object.keys(this.db.entityTables) as SyncEntityType[]) {
          const table = this.db.entityTable(entityType);
          const keys = await table.toCollection().primaryKeys();
          await table.bulkDelete(keys.filter((entityId) => !pending.has(entityKey({ entityType, entityId }))));
        }
      }
      for (const change of page.changes) {
        const key = entityKey(change);
        const entry = pending.get(key);
        if (entry) {
          entry.remoteChange = latestChange(entry.remoteChange, change);
          await this.db.outbox.update(entry.queueId!, { remoteChange: entry.remoteChange });
        } else {
          await this.applyChange(change);
        }
      }
      await this.db.syncMeta.put({ id: 'sync', lastSeq: page.lastSeq });
    });
  }

  private async applyChange(change: SyncChange): Promise<void> {
    const table = this.db.entityTable(change.entityType);
    const local = await table.get(change.entityId);
    const version = changeVersion(change);
    if (local && local.version > version) return;
    if (change.op === 'upsert') await table.put(change.payload);
    else if (local) await table.put({ ...local, version, deletedAt: change.deletedAt });
  }

  private handleOnline = (): void => {
    if (navigator.onLine === false || !this.api.getAccessToken()) return;
    this.socket.start();
    this.syncNow();
  };

  private handleVisibilityChange = (): void => {
    if (globalThis.document?.visibilityState === 'visible') this.syncNow();
  };

  private handleEvent = (event: SyncSocketEvent): void => {
    if (event.type === 'sync_available') {
      void this.applyInlineChanges(event).then((applied) => {
        if (!applied) this.syncNow();
      }).catch((error: unknown) => {
        this.onError?.(error);
        this.syncNow();
      });
    } else if (event.type === 'preferences_updated' || event.type === 'focus_state_changed') {
      this.syncNow();
    }
    this.onEvent?.(event);
    for (const listener of this.eventListeners) listener(event);
  };

  private async applyInlineChanges(event: SyncSocketEvent): Promise<boolean> {
    const body = (event.payload ?? event.data) as { latest_seq?: unknown; changes?: unknown } | undefined;
    if (!body || !isVersion(body.latest_seq) || !Array.isArray(body.changes)) return false;
    const latestSeq = body.latest_seq;
    const changes = body.changes.map((value) => {
      if (!value || typeof value !== 'object') throw new Error('Invalid inline sync change');
      const decoded = decodeEntity(value) as SyncChange & { seq?: unknown };
      this.validateChange(decoded);
      if (!isVersion(decoded.seq)) throw new Error('Invalid inline sync sequence');
      return decoded as SyncChange & { seq: number };
    });
    for (let index = 1; index < changes.length; index += 1) {
      if (changes[index]!.seq !== changes[index - 1]!.seq! + 1) return false;
    }
    const localLastSeq = (await this.db.syncMeta.get('sync'))?.lastSeq ?? 0;
    if (changes.length > 0 && changes[0]!.seq! > localLastSeq + 1) return false;
    const pageChanges = changes.filter((change) => change.seq! > localLastSeq);
    if (pageChanges.length > 0 && pageChanges[0]!.seq! !== localLastSeq + 1) return false;
    if (latestSeq > localLastSeq && (pageChanges.length === 0 || pageChanges.at(-1)!.seq !== latestSeq)) return false;
    if (latestSeq < localLastSeq || (changes.length > 0 && changes.at(-1)!.seq! > latestSeq)) return false;
    await this.exclusive(async () => {
      await this.commitChanges({ lastSeq: latestSeq, changes: pageChanges }, false);
    });
    return true;
  }

  private handleConnectionChange = (connected: boolean): void => {
    this.socketConnected = connected;
    if (connected) this.syncNow();
    for (const listener of this.connectionListeners) listener(connected);
  };

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (navigator.onLine === false || !this.api.getAccessToken()) return;
      if (this.backgroundRun) {
        this.runAgain = true;
        return;
      }
      this.backgroundRun = this.synchronize().finally(() => {
        this.backgroundRun = undefined;
        if (this.runAgain) {
          this.runAgain = false;
          this.schedule(this.debounceMs);
        }
      });
    }, delay);
  }

  private async synchronize(): Promise<void> {
    const signal = this.lifecycle?.signal;
    const errors: unknown[] = [];
    try { await this.pushOutbox(); } catch (error) { errors.push(error); }
    try { await this.pullDelta(); } catch (error) { errors.push(error); }
    if (signal?.aborted) return;
    let retry = false;
    for (const error of errors) {
      this.onError?.(error);
      if (isRetryable(error)) retry = true;
    }
    if (!retry) {
      this.retryCount = 0;
    } else if (this.timer === undefined) {
      const backoff = Math.min(30_000, 1000 * 2 ** Math.min(this.retryCount++, 5));
      this.schedule(backoff);
    }
  }
}

let workspace = apiClient.getWorkspaceKey();
export let syncEngine = new SyncEngine({ db, workspace });
apiClient.subscribeSession(() => {
  const next = apiClient.getWorkspaceKey();
  if (next === workspace) return;
  syncEngine.stop();
  syncEngine = new SyncEngine({ db, workspace: next });
  workspace = next;
});
