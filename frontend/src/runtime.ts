import { t, useI18nStore } from './i18n';
import { demoLocalKey, isDemoMode } from './demo/demoMode';
﻿import { liveQuery, type Table } from 'dexie';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { apiClient } from './lib/apiClient';
import { clampUserError, formatUserError } from './lib/formatUserError';
import { isAndroidCapacitor, syncWidgetData } from './native/androidBridge';
import { isTauri, notifyDesktopWidget, onDesktopTaskReminderAction, showDesktopTaskReminder } from './native/tauriBridge';
import { reconcileAndroidReminders, scheduleForegroundReminders, taskReminders } from './native/taskReminders';
import type { ReminderStyle } from './native/reminderChannel';
import { reminderNotificationBody, taskReminderTiming } from './native/reminderTiming';
import { db } from './storage/db';
import { syncEngine } from './storage/syncEngine';
import { useAppearanceStore } from './theme/appearanceStore';
import type { SyncEntities, SyncEntityType, UserPreferences, UserProfile } from './types/domain';

export { apiClient, db, syncEngine };

const preferenceDefaults = {
  theme: 'system' as const,
  sleepModeEnabled: false,
  weekViewOpacity: 0.68,
  weekColorMode: 'tag' as const,
  defaultPomodoroMin: 25,
  defaultShortBreakMin: 5,
  defaultLongBreakMin: 15,
  defaultLongBreakEvery: 4,
  reminderStyle: 'card' as const,
};
const preferenceEvent = 'dailyos:preferences-updated';
const pendingPreferencesKey = (workspace: string) => demoLocalKey(`dailyos-pending-preferences:${workspace}`);

function publishPreferences(): void { globalThis.dispatchEvent?.(new Event(preferenceEvent)); }

function readPendingPreferences(workspace: string): Record<string, unknown> {
  try {
    const pending: unknown = JSON.parse(globalThis.localStorage?.getItem(pendingPreferencesKey(workspace)) ?? '{}');
    return pending && typeof pending === 'object' && !Array.isArray(pending) ? pending as Record<string, unknown> : {};
  } catch { return {}; }
}

export async function syncPendingPreferences(userId = apiClient.getUserId()): Promise<void> {
  if (!userId || userId !== apiClient.getUserId() || (!isDemoMode() && !navigator.onLine)) return;
  const workspace = apiClient.getWorkspaceKey();
  const pending = readPendingPreferences(workspace);
  if (!Object.keys(pending).length) return;
  await apiClient.request('/api/v1/preferences', { method: 'PATCH', json: { prefs_json: pending } });
  const remaining = readPendingPreferences(workspace);
  for (const [key, value] of Object.entries(pending)) {
    if (JSON.stringify(remaining[key]) === JSON.stringify(value)) delete remaining[key];
  }
  try {
    if (Object.keys(remaining).length) globalThis.localStorage?.setItem(pendingPreferencesKey(workspace), JSON.stringify(remaining));
    else globalThis.localStorage?.removeItem(pendingPreferencesKey(workspace));
  } catch { /* The IndexedDB copy remains the device-local fallback. */ }
}

export function useUserId(): string {
  return useSyncExternalStore(subscribeToUser, readUserId, () => '');
}

const subscribeToUser = (listener: () => void) => apiClient.subscribeSession(listener);
const readUserId = () => apiClient.getUserId() ?? '';

export function startNativeWorkspace(userId: string): () => void {
  const database = db;
  const workspace = apiClient.getWorkspaceKey();
  const android = isAndroidCapacitor();
  const desktop = isTauri();
  let active = true;
  let clearTimers: (() => void) | undefined;
  let widgetSignature = '';
  let reminderSignature = '';
  let work: Promise<void> = Promise.resolve();
  const snoozed = new Map<string, ReturnType<typeof setTimeout>>();
  const handleReminderError = (error: unknown) => console.error('DailyOS reminder action failed', error);
  const unlisten = desktop && userId ? onDesktopTaskReminderAction(({ taskId, action }) => {
    clearTimeout(snoozed.get(taskId));
    snoozed.delete(taskId);
    const readTask = async () => {
      const task = await database.tasks.get(taskId);
      return active && workspace === apiClient.getWorkspaceKey() && task?.userId === userId && !task.deletedAt && task.status === 'todo' ? task : undefined;
    };
    if (action === 'complete') {
      void readTask().then(async (task) => {
        if (task) await upsertEntity('task', taskId, { status: 'completed', completedAt: new Date().toISOString() });
      }).catch(handleReminderError);
    } else if (action === 'snooze') {
      snoozed.set(taskId, setTimeout(() => {
        snoozed.delete(taskId);
        void readTask().then(async (task) => {
          if (task) await showDesktopTaskReminder(taskId, task.title, reminderNotificationBody(taskReminderTiming(task), task.content ?? ''));
        }).catch(handleReminderError);
      }, 15 * 60_000));
    }
  }).catch((error: unknown) => { handleReminderError(error); return () => undefined; }) : undefined;
  const refresh = () => work = work.then(async () => {
    if (!active || workspace !== apiClient.getWorkspaceKey()) return;
    const [rows, sessions] = userId ? await Promise.all([
      database.tasks.where('userId').equals(userId).toArray(),
      database.focusSessions.where('userId').equals(userId).toArray(),
    ]) : [[], []];
    if (!active || workspace !== apiClient.getWorkspaceKey()) return;
    const tasks = rows.filter((task) => !task.deletedAt);
    if (android || desktop) {
      const focus = sessions.filter((session) => !session.deletedAt && ['running', 'paused'].includes(session.status))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
      const focusStatus = focus?.status === 'running' ? 'running' : focus?.status === 'paused' ? 'paused' : 'idle';
      const day = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });
      const today = day.format(new Date());
      const widgetTasks = tasks.filter((task) => {
        const date = task.dueAt ?? task.startAt;
        return date && task.status !== 'abandoned' && day.format(new Date(date)) === today;
      }).sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed') || a.sortOrder - b.sortOrder)
        .map(({ id, title, status, version }) => ({ id, title, completed: status === 'completed', version }));
      const focusLabel = t(focusStatus === 'running' ? 'runtime.focusRunning' : focusStatus === 'paused' ? 'runtime.focusPaused' : 'runtime.focusIdle');
      const signature = JSON.stringify([widgetTasks, focusStatus, focusLabel]);
      if (widgetSignature !== signature) {
        if (android) await syncWidgetData({ tasks: widgetTasks, focusStatus: focusLabel });
        if (desktop) await notifyDesktopWidget(focusStatus);
        widgetSignature = signature;
      }
    }
    if (!active || workspace !== apiClient.getWorkspaceKey()) return;
    const reminders = taskReminders(tasks, android ? Number.NEGATIVE_INFINITY : Date.now());
    const savedPrefs = userId ? await database.userPreferences.get(userId) : undefined;
    if (!active || workspace !== apiClient.getWorkspaceKey()) return;
    const style: ReminderStyle = savedPrefs?.reminderStyle === 'toast' ? 'toast' : 'card';
    const signature = JSON.stringify([reminders, style]);
    if (signature === reminderSignature) return;
    if (android) await reconcileAndroidReminders(reminders);
    else {
      clearTimers?.();
      clearTimers = scheduleForegroundReminders(reminders, desktop, style);
    }
    reminderSignature = signature;
  }).catch((error: unknown) => {
    console.error('DailyOS widget or reminder update failed', error);
  });
  const subscription = liveQuery(async () => userId ? Promise.all([
    database.tasks.where('userId').equals(userId).toArray(),
    database.focusSessions.where('userId').equals(userId).toArray(),
  ]) : []).subscribe({
    next: () => { void refresh(); },
    error: (error: unknown) => console.error('DailyOS native data subscription failed', error),
  });
  const dateCheck = setInterval(refresh, 60_000);
  const stopLocaleSubscription = useI18nStore.subscribe((state, previous) => {
    if (state.locale !== previous.locale) void refresh();
  });
  return () => {
    active = false;
    clearInterval(dateCheck);
    clearTimers?.();
    snoozed.forEach((timer) => clearTimeout(timer));
    void unlisten?.then((stop) => stop());
    subscription.unsubscribe();
    stopLocaleSubscription();
  };
}

export function useEntities<T extends SyncEntityType>(entityType: T): SyncEntities[T][] {
  const userId = useUserId();
  const table = db.entityTable(entityType) as Table<SyncEntities[T] & { deletedAt?: string | null }, string>;
  const [entities, setEntities] = useState<SyncEntities[T][]>([]);
  useEffect(() => {
    setEntities([]);
    if (!userId) return;
    const subscription = liveQuery(() => table.toArray()).subscribe({
      next: (rows) => setEntities(rows.filter((row) => {
        const owned = row as SyncEntities[T] & { userId?: string };
        return (entityType === 'userProfile' ? owned.id === userId : owned.userId === userId) && !owned.deletedAt;
      }) as SyncEntities[T][]),
      error: (error: unknown) => console.error('DailyOS local data subscription failed', error),
    });
    return () => subscription.unsubscribe();
  }, [entityType, table, userId]);
  return entities;
}

function toPreferenceRecord(userId: string, preferences: Partial<UserPreferences> = {}, version = 0): UserPreferences {
  return {
    id: userId, userId, version, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null,
    ...preferenceDefaults, ...preferences,
  };
}

export function usePreferences(): UserPreferences {
  const userId = useUserId();
  const database = db;
  const [preferences, setPreferences] = useState<UserPreferences>(toPreferenceRecord(''));
  useEffect(() => {
    let active = true;
    setPreferences(toPreferenceRecord(userId));
    if (!userId) return;
    const refreshLocal = () => {
      void database.userPreferences.get(userId).then((saved) => { if (active && saved) setPreferences(saved); });
    };
    globalThis.addEventListener(preferenceEvent, refreshLocal);
    void (async () => {
      const cached = await database.userPreferences.get(userId);
      if (active && cached) {
        setPreferences(cached);
        useAppearanceStore.getState().applyAppearancePreferences(cached);
      }
      try {
        const response = await apiClient.request<{ prefs_json?: Record<string, unknown>; version?: number }>('/api/v1/preferences');
        if (!active) return;
        const remote = toPreferenceRecord(userId, (response.prefs_json ?? {}) as Partial<UserPreferences>, response.version);
        await database.userPreferences.put(remote);
        if (!active) return;
        setPreferences(remote);
        useAppearanceStore.getState().applyAppearancePreferences(remote);
      } catch { /* Cached preferences remain available offline. */ }
    })();
    return () => { active = false; globalThis.removeEventListener(preferenceEvent, refreshLocal); };
  }, [userId, database]);
  return preferences;
}

export async function refreshPreferences(userId = apiClient.getUserId()): Promise<UserPreferences | undefined> {
  if (!userId || userId !== apiClient.getUserId()) return undefined;
  const database = db;
  const response = await apiClient.request<{ prefs_json?: Record<string, unknown>; version?: number }>('/api/v1/preferences');
  const preferences = toPreferenceRecord(userId, (response.prefs_json ?? {}) as Partial<UserPreferences>, response.version);
  await database.userPreferences.put(preferences);
  if (database === db) useAppearanceStore.getState().applyAppearancePreferences(preferences);
  publishPreferences();
  return preferences;
}

export async function updatePreferences(patch: Partial<UserPreferences>): Promise<string> {
  const userId = apiClient.getUserId();
  if (!userId) throw new Error(t('runtime.preferencesLogin'));
  const database = db;
  const workspace = apiClient.getWorkspaceKey();
  const current = await database.userPreferences.get(userId);
  const next = toPreferenceRecord(userId, { ...current, ...patch }, current?.version ?? 0);
  await database.userPreferences.put(next);
  if (database === db) useAppearanceStore.getState().applyAppearancePreferences(next);
  const pending = { ...readPendingPreferences(workspace), ...patch };
  try { globalThis.localStorage?.setItem(pendingPreferencesKey(workspace), JSON.stringify(pending)); } catch { /* IndexedDB still preserves this device's immediate preference. */ }
  publishPreferences();
  if (workspace === apiClient.getWorkspaceKey()) await syncPendingPreferences(userId);
  publishPreferences();
  return 'preferences:' + userId;
}

export async function saveProfile(patch: Partial<UserProfile>): Promise<UserProfile> {
  const id = apiClient.getUserId();
  if (!id) throw new Error(t('runtime.profileLogin'));
  const database = db;
  const workspace = apiClient.getWorkspaceKey();
  const previous = await database.userProfiles.get(id);
  const optimistic = {
    ...previous, ...patch, id, version: previous?.version ?? 0,
    phoneE164: patch.phoneE164 ?? previous?.phoneE164 ?? '',
    nickname: patch.nickname === undefined ? previous?.nickname ?? null : patch.nickname,
    bio: patch.bio === undefined ? previous?.bio ?? null : patch.bio,
    avatarFileId: patch.avatarFileId === undefined ? previous?.avatarFileId ?? null : patch.avatarFileId,
    createdAt: previous?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null,
  } as UserProfile;
  await database.userProfiles.put(optimistic);
  const payload = Object.fromEntries(Object.entries(patch).map(([key, value]) => [
    key.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase()), value,
  ]));
  if (workspace !== apiClient.getWorkspaceKey()) return optimistic;
  const response = await apiClient.request<Record<string, unknown>>('/api/v1/me', { method: 'PATCH', json: payload });
  const profile = {
    ...optimistic,
    id: String(response.id ?? id),
    phoneE164: String(response.phone_e164 ?? optimistic.phoneE164),
    nickname: (response.nickname as string | null) ?? null,
    bio: (response.bio as string | null) ?? null,
    avatarFileId: (response.avatar_file_id as string | null) ?? null,
    version: Number(response.version ?? optimistic.version),
    updatedAt: String(response.updated_at ?? new Date().toISOString()),
  };
  await database.userProfiles.put(profile);
  return profile;
}

export async function refreshProfile(): Promise<UserProfile | undefined> {
  const id = apiClient.getUserId();
  if (!id) return undefined;
  const database = db;
  const response = await apiClient.request<Record<string, unknown>>('/api/v1/me');
  const profile: UserProfile = {
    id, version: Number(response.version ?? 0), createdAt: String(response.created_at ?? new Date().toISOString()),
    updatedAt: String(response.updated_at ?? new Date().toISOString()), deletedAt: null, phoneE164: String(response.phone_e164 ?? ''),
    nickname: (response.nickname as string | null) ?? null, bio: (response.bio as string | null) ?? null,
    avatarFileId: (response.avatar_file_id as string | null) ?? null,
  };
  await database.userProfiles.put(profile);
  return profile;
}

export async function upsertEntity<T extends Exclude<SyncEntityType, 'userProfile' | 'userPreferences'>>(
  entityType: T, entityId: string, payload: Partial<SyncEntities[T]>,
): Promise<string> {
  const userId = apiClient.getUserId();
  if (!userId) throw new Error(t('runtime.syncLogin'));
  return syncEngine.enqueueMutation({ entityType, entityId, op: 'upsert', payload: { ...payload, userId } as Partial<SyncEntities[T]> });
}

export async function deleteEntity<T extends Exclude<SyncEntityType, 'userProfile' | 'userPreferences'>>(
  entityType: T, entityId: string,
): Promise<string> {
  return syncEngine.enqueueMutation({ entityType, entityId, op: 'delete' });
}

export function describeError(error: unknown): string {
  if (error && typeof error === 'object' && 'body' in error) {
    const { status, body } = error as { status?: unknown; body: unknown };
    return formatUserError(typeof status === 'number' ? status : undefined, body);
  }
  return clampUserError(error instanceof Error ? error.message : t('runtime.offline'));
}
