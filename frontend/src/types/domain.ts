import type { LanguagePreference } from '../i18n/types';

export interface VersionedEntity {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

interface UserOwnedEntity extends VersionedEntity {
  userId: string;
}

type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
export interface JsonObject {
  [key: string]: JsonValue;
}

export interface UserProfile extends VersionedEntity {
  phoneE164: string;
  nickname: string | null;
  bio: string | null;
  avatarFileId: string | null;
}

export type ThemePreference = 'light' | 'dark' | 'system';
export type WeekColorMode = 'tag' | 'project' | 'priority';

export type StatsWidgetType = 'heatmap' | 'bar' | 'donut' | 'kpi';

export interface StatsWidgetConfig {
  id: string;
  type: StatsWidgetType;
  title: string;
  /** Metric key; valid values depend on `type` (see StatsView). */
  metric: string;
  color: string;
  /** Day range for bar widgets. */
  range?: 7 | 14;
  /** Grid columns occupied: 1 = half width, 2 = full width. */
  span: 1 | 2;
}

export interface UserPreferences extends UserOwnedEntity {
  language?: LanguagePreference;
  language_updated_at?: string | null;
  theme: ThemePreference;
  weekViewOpacity: number;
  weekViewColor?: string | null;
  weekColorMode: WeekColorMode;
  defaultPomodoroMin: number;
  sleepModeEnabled: boolean;
  defaultShortBreakMin: number;
  defaultLongBreakMin: number;
  defaultLongBreakEvery: number;
  homePage?: string;
  navOrder?: string[];
  navPinned?: string[];
  /** Sidebar tag ids in the user's drag-and-drop order. */
  tagOrder?: string[];
  avatarDataUrl?: string | null;
  statsCanvas?: StatsWidgetConfig[];
  /** Desktop reminder presentation: self-drawn floating card or OS toast. */
  reminderStyle?: 'card' | 'toast';
}

export interface Project extends UserOwnedEntity {
  name: string;
  parentId: string | null;
  colorHex: string | null;
  icon: string | null;
  sortOrder: number;
  isFolder: boolean;
}

export interface Tag extends UserOwnedEntity {
  name: string;
  colorHex: string | null;
  opacity: number;
  sortOrder: number;
}

export type TaskPriority = 0 | 1 | 2 | 3;
export type TaskStatus = 'todo' | 'completed' | 'abandoned';

export interface Task extends UserOwnedEntity {
  projectId: string | null;
  title: string;
  content: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  isAllDay: boolean;
  startAt: string | null;
  endAt: string | null;
  dueAt: string | null;
  completedAt: string | null;
  timezone: string | null;
  rrule: JsonObject | null;
  tagIds: string[];
  reminderOffsets: number[];
  sortOrder: number;
}

export interface Subtask extends UserOwnedEntity {
  taskId: string;
  title: string;
  isCompleted: boolean;
  sortOrder: number;
}

export interface TaskComment extends UserOwnedEntity {
  taskId: string;
  content: string;
  kind: 'comment' | 'log' | 'ai_note';
}

export interface Attachment extends UserOwnedEntity {
  taskId: string | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

export interface SmartFilter extends UserOwnedEntity {
  name: string;
  icon: string | null;
  colorHex: string | null;
  query: JsonObject;
  sortOrder: number;
}

export interface FocusSession extends UserOwnedEntity {
  taskId: string | null;
  mode: 'pomodoro' | 'stopwatch';
  status: 'running' | 'paused' | 'completed' | 'abandoned';
  plannedMinutes: number | null;
  actualSeconds: number;
  note: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface Habit extends UserOwnedEntity {
  name: string;
  icon: string | null;
  colorHex: string | null;
  frequency: JsonObject;
  targetCount: number;
  reminderTime: string | null;
  sortOrder: number;
  archivedAt: string | null;
}

export interface HabitCheckin extends UserOwnedEntity {
  habitId: string;
  /** Calendar date in `timezone` (YYYY-MM-DD). */
  checkinDate: string;
  timezone: string;
  count: number;
  note: string | null;
}

export interface SyncEntities {
  userProfile: UserProfile;
  userPreferences: UserPreferences;
  project: Project;
  tag: Tag;
  task: Task;
  subtask: Subtask;
  taskComment: TaskComment;
  attachment: Attachment;
  smartFilter: SmartFilter;
  focusSession: FocusSession;
  habit: Habit;
  habitCheckin: HabitCheckin;
}

export type SyncEntityType = keyof SyncEntities;
export type SyncOperation = 'upsert' | 'delete';

export interface SyncMutation<T extends SyncEntityType = SyncEntityType> {
  clientMutationId: string;
  entityType: T;
  entityId: string;
  op: SyncOperation;
  baseVersion: number | null;
  payload: Partial<SyncEntities[T]> | null;
  createdAt: string;
}

type SyncUpsertChange = {
  [T in SyncEntityType]: {
    entityType: T;
    entityId: string;
    op: 'upsert';
    payload: SyncEntities[T];
  };
}[SyncEntityType];

export type SyncChange = SyncUpsertChange | {
  entityType: SyncEntityType;
  entityId: string;
  op: 'delete';
  version: number;
  deletedAt: string;
};

export interface SyncPullResponse {
  lastSeq: number;
  changes: SyncChange[];
  hasMore?: boolean;
}
