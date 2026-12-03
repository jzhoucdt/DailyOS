import Dexie, { type Table } from 'dexie';
import { isDemoMode } from '../demo/demoMode';
import { apiClient } from '../lib/apiClient';
import type {
  Attachment,
  FocusSession,
  Habit,
  HabitCheckin,
  Project,
  SmartFilter,
  Subtask,
  SyncChange,
  SyncEntities,
  SyncEntityType,
  SyncMutation,
  Tag,
  Task,
  TaskComment,
  UserPreferences,
  UserProfile,
} from '../types/domain';

export interface OutboxEntry extends SyncMutation {
  queueId?: number;
  status: 'pending' | 'conflict' | 'failed';
  retryCount: number;
  conflictVersion?: number;
  remoteChange?: SyncChange;
  error?: string;
}

export interface SyncMeta {
  id: 'sync' | 'demo';
  lastSeq: number;
  demoGeneration?: string;
}

export interface TaskAttachmentUpload {
  id: string;
  userId: string;
  taskId: string;
  file: Blob;
  filename: string;
  createdAt: string;
  uploaded?: Pick<Attachment, 'id' | 'filename' | 'mimeType' | 'sizeBytes' | 'sha256'>;
  error?: string;
}

type SyncEntityTables = { [T in SyncEntityType]: Table<SyncEntities[T], string> };

export class DailyOSDB extends Dexie {
  declare userProfiles: Table<UserProfile, string>;
  declare userPreferences: Table<UserPreferences, string>;
  declare projects: Table<Project, string>;
  declare tags: Table<Tag, string>;
  declare tasks: Table<Task, string>;
  declare subtasks: Table<Subtask, string>;
  declare taskComments: Table<TaskComment, string>;
  declare attachments: Table<Attachment, string>;
  declare taskAttachmentUploads: Table<TaskAttachmentUpload, string>;
  declare smartFilters: Table<SmartFilter, string>;
  declare focusSessions: Table<FocusSession, string>;
  declare habits: Table<Habit, string>;
  declare habitCheckins: Table<HabitCheckin, string>;
  declare outbox: Table<OutboxEntry, number>;
  declare syncMeta: Table<SyncMeta, SyncMeta['id']>;

  readonly entityTables: SyncEntityTables;

  constructor(name = 'DailyOSDB') {
    super(name);

    this.version(1).stores({
      userProfiles: 'id',
      userPreferences: 'id, userId',
      projects: 'id, parentId, sortOrder',
      tags: 'id, name',
      tasks: 'id, projectId, status, startAt, endAt, dueAt, *tagIds',
      subtasks: 'id, taskId, [taskId+sortOrder]',
      taskComments: 'id, taskId, [taskId+createdAt]',
      attachments: 'id, taskId',
      smartFilters: 'id, sortOrder',
      focusSessions: 'id, taskId, startedAt',
      habits: 'id, sortOrder',
      habitCheckins: 'id, habitId, checkinDate, [habitId+checkinDate]',
      outbox: '++queueId, &clientMutationId, status, createdAt, [entityType+entityId]',
      syncMeta: 'id',
    });

    this.version(2).stores({ taskAttachmentUploads: 'id, userId, taskId, [userId+taskId]' });
    this.version(3).stores({
      tasks: 'id, userId, projectId, status, startAt, endAt, dueAt, *tagIds',
      focusSessions: 'id, userId, taskId, startedAt',
    });

    this.entityTables = {
      userProfile: this.userProfiles,
      userPreferences: this.userPreferences,
      project: this.projects,
      tag: this.tags,
      task: this.tasks,
      subtask: this.subtasks,
      taskComment: this.taskComments,
      attachment: this.attachments,
      smartFilter: this.smartFilters,
      focusSession: this.focusSessions,
      habit: this.habits,
      habitCheckin: this.habitCheckins,
    };
  }

  entityTable<T extends SyncEntityType>(entityType: T): Table<SyncEntities[T], string> {
    return this.entityTables[entityType] as Table<SyncEntities[T], string>;
  }
}

export function workspaceDatabaseName(key: string): string {
  if (isDemoMode()) return 'DailyOSDB:demo';
  return key ? 'DailyOSDB:' + encodeURIComponent(key) : 'DailyOSDB:signed-out';
}

export let db = new DailyOSDB(workspaceDatabaseName(''));
apiClient.subscribeSession(() => {
  const name = workspaceDatabaseName(apiClient.getWorkspaceKey());
  if (db.name !== name) db = new DailyOSDB(name);
});
