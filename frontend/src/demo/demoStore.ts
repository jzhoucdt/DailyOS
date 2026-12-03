import { getLocale, useI18nStore } from '../i18n';
import type { ResolvedLocale } from '../i18n/types';
import { toDateKey } from '../features/habits/habitSchedule';
import type { SyncChange, SyncEntities, SyncEntityType } from '../types/domain';
import { createDemoSeed, type DemoSeed } from './demoSeed';

export const demoStorageKey = 'dailyos_demo_state_v1';

type SequencedChange = SyncChange & { seq: number; createdAt: string };
export interface DemoPushResult {
  client_mutation_id: string;
  status: string;
  version?: number;
  seq?: number;
  reason?: string;
  error?: string;
  entity?: unknown;
  change?: unknown;
}

export interface DemoPat {
  id: string;
  key_prefix: string;
  name: string;
  scopes: string[];
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}

export interface DemoState {
  readonly cacheGeneration: string;
  readonly seedDay: string;
  readonly seedLocale: ResolvedLocale;
  readonly createdAt: string;
  mutated: boolean;
  entities: DemoSeed;
  latestSeq: number;
  changes: SequencedChange[];
  results: Record<string, DemoPushResult>;
  theme: { custom_theme: unknown; updated_at: string | null };
  pats: DemoPat[];
  files: Record<string, string>;
}

let memoryState: DemoState | undefined;
let storedSnapshot: string | null = null;

export function recordDemoChange(state: DemoState, change: SyncChange, createdAt = new Date().toISOString()): SequencedChange {
  const next = { ...change, seq: ++state.latestSeq, createdAt };
  state.changes.push(next);
  if (state.changes.length > 512) state.changes.shift();
  return next;
}

function freshState(locale: ResolvedLocale, now: Date): DemoState {
  const createdAt = now.toISOString();
  const entities = createDemoSeed(locale, now);
  const preferences = entities.userPreferences[0];
  if (preferences) {
    const { preference, updatedAt } = useI18nStore.getState();
    preferences.language = preference === 'system' && getLocale() === locale ? 'system' : locale;
    preferences.language_updated_at = updatedAt === null ? null : new Date(updatedAt).toISOString();
  }
  const state: DemoState = {
    cacheGeneration: crypto.randomUUID(),
    seedDay: toDateKey(now),
    seedLocale: locale,
    createdAt,
    mutated: false,
    entities,
    latestSeq: 0,
    changes: [],
    results: {},
    theme: { custom_theme: null, updated_at: null },
    pats: [],
    files: {},
  };
  for (const entityType of Object.keys(entities) as SyncEntityType[]) {
    for (const payload of entities[entityType]) {
      recordDemoChange(state, { entityType, entityId: payload.id, op: 'upsert', payload } as SyncChange, createdAt);
    }
  }
  return state;
}

export function saveDemoState(state: DemoState): boolean {
  const snapshot = JSON.stringify(state);
  memoryState = state;
  try {
    globalThis.localStorage?.setItem(demoStorageKey, snapshot);
    storedSnapshot = snapshot;
    return true;
  } catch {
    // Storage availability can vary in private browsing. Keep the active session usable.
    return false;
  }
}

function loadDemoState(): DemoState | undefined {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return memoryState;
    const snapshot = storage.getItem(demoStorageKey);
    if (snapshot !== storedSnapshot) {
      memoryState = undefined;
      if (snapshot) {
        const parsed = JSON.parse(snapshot) as DemoState | null;
        if (parsed?.cacheGeneration && parsed.entities && Array.isArray(parsed.changes)) memoryState = parsed;
      }
      storedSnapshot = snapshot;
    }
  } catch { /* Continue with the state already loaded for this session. */ }
  return memoryState;
}

export function resetDemoState(locale = getLocale(), now = new Date()): DemoState {
  const state = freshState(locale, now);
  saveDemoState(state);
  return state;
}

export function readDemoState(): DemoState {
  return loadDemoState() ?? resetDemoState();
}

export function initializeDemoState(locale = getLocale(), now = new Date()): DemoState {
  const state = loadDemoState();
  if (!state || (!state.mutated && (state.seedDay !== toDateKey(now) || state.seedLocale !== locale))) {
    return resetDemoState(locale, now);
  }
  return state;
}

export function setDemoLanguage(locale: ResolvedLocale): boolean {
  const state = readDemoState();
  if (!state.mutated && locale !== state.seedLocale) {
    resetDemoState(locale);
    return true;
  }
  return false;
}

export function putDemoEntity<T extends SyncEntityType>(state: DemoState, entityType: T, row: SyncEntities[T]): void {
  const rows = state.entities[entityType];
  const index = rows.findIndex((existing) => existing.id === row.id);
  if (index === -1) rows.push(row);
  else rows[index] = row;
}
