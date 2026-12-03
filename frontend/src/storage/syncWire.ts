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
export const wireEntityTypes: Record<string, string> = {
  taskComment: 'task_comment', habitCheckin: 'habit_checkin', focusSession: 'focus_session',
  smartFilter: 'smart_filter', userPreferences: 'user_preference', userProfile: 'user_profile',
};
export const domainEntityTypes = Object.fromEntries(Object.entries(wireEntityTypes).map(([domain, wire]) => [wire, domain]));

function convertFields(value: unknown, fields: Record<string, string>, fallback: (key: string) => string): unknown {
  if (Array.isArray(value)) return value.map((item) => convertFields(item, fields, fallback));
  if (typeof value !== 'object' || value === null || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    fields[key] ?? fallback(key), key === 'entity_type' && typeof item === 'string' ? domainEntityTypes[item] ?? item : convertFields(item, fields, fallback),
  ]));
}

export function encodeEntity(value: unknown): unknown {
  return convertFields(value, wireFields, (key) => key.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase()));
}

export function decodeEntity(value: unknown): unknown {
  return convertFields(value, domainFields, (key) => key.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase()));
}
