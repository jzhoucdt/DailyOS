import { t, type MessageKey } from '../../i18n';
import { upsertEntity } from '../../runtime';
import type { JsonObject, Project, Task, TaskPriority } from '../../types/domain';

export const priorityOptions = [
  { value: 0, get label() { return t('tasks.noPriority'); }, color: 'var(--priority-none)' },
  { value: 1, get label() { return t('tasks.lowPriority'); }, color: 'var(--priority-low)' },
  { value: 2, get label() { return t('tasks.mediumPriority'); }, color: 'var(--priority-medium)' },
  { value: 3, get label() { return t('tasks.highPriority'); }, color: 'var(--priority-high)' },
] as const;

export const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function localDateTime(iso: string | null, timeZone = timezone): string {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const options: Intl.DateTimeFormatOptions = {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  };
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', options).formatToParts(date);
  } catch {
    parts = new Intl.DateTimeFormat('en-US', { ...options, timeZone: timezone }).formatToParts(date);
  }
  const value = (part: Intl.DateTimeFormatPartTypes) => parts.find(({ type }) => type === part)?.value;
  return `${value('year')}-${value('month')}-${value('day')}T${value('hour')}:${value('minute')}`;
}

export function toIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value.length === 10 ? `${value}T00:00` : value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function taskDay(task: Task): string {
  return localDateTime(task.dueAt ?? task.startAt, task.isAllDay ? task.timezone ?? timezone : timezone).slice(0, 10);
}

export function currentDate(offset = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return localDateTime(date.toISOString()).slice(0, 10);
}

export function childProjectIds(projects: Project[], id: string): Set<string> {
  const included = new Set([id]);
  let added: boolean;
  do {
    added = false;
    for (const project of projects) {
      if (project.parentId && included.has(project.parentId) && !included.has(project.id)) {
        included.add(project.id);
        added = true;
      }
    }
  } while (added);
  return included;
}

export function nextSortOrder(items: { sortOrder: number }[]): number {
  return Math.min(2_147_483_647, items.reduce((largest, item) => Math.max(largest, item.sortOrder), 0) + 1);
}

export function tagLabel(name: string): string {
  return `#${name.replace(/^#+/, '')}`;
}

export function matchSmartFilter(task: Task, query: JsonObject, now = currentDate()): boolean {
  const priority = query.priority;
  const projectId = query.projectId ?? query.project_id;
  const tagIds = query.tagIds ?? query.tag_ids;
  const status = query.status;
  const day = taskDay(task);
  const start = new Date(`${now}T12:00:00`);
  start.setDate(start.getDate() + 6);
  const weekEnd = localDateTime(start.toISOString()).slice(0, 10);
  return (typeof priority !== 'number' || task.priority === priority)
    && (typeof projectId !== 'string' || task.projectId === projectId)
    && (!Array.isArray(tagIds) || tagIds.every((id) => typeof id === 'string' && task.tagIds.includes(id)))
    && (typeof status !== 'string' || task.status === status)
    && (query.when !== 'today' || day === now)
    && (query.when !== 'next7' || (day >= now && day <= weekEnd))
    && (query.when !== 'overdue' || Boolean(day && day < now && task.status === 'todo'));
}

export function taskDraft(userId: string, title: string, projectId: string | null, priority: TaskPriority, dueDay: string, tagIds: string[], sortOrder: number): Partial<Task> {
  return {
    userId, title, projectId, priority, tagIds, sortOrder, content: null, status: 'todo',
    isAllDay: Boolean(dueDay), startAt: null, endAt: null, dueAt: toIso(dueDay), completedAt: null,
    timezone, rrule: null, reminderOffsets: [],
  };
}

export async function logTaskActivity(userId: string, taskId: string, content: string) {
  await upsertEntity('taskComment', crypto.randomUUID(), { userId, taskId, content, kind: 'log' });
}

const taskStatusActivities = {
  completed: { content: '完成了任务', key: 'tasks.activityCompleted' },
  reopened: { content: '重新打开任务', key: 'tasks.activityReopened' },
  abandoned: { content: '放弃了任务', key: 'tasks.activityAbandoned' },
  restored: { content: '恢复了任务', key: 'tasks.activityRestored' },
} satisfies Record<string, { content: string; key: MessageKey }>;

export function logTaskStatusActivity(userId: string, taskId: string, activity: keyof typeof taskStatusActivities) {
  return logTaskActivity(userId, taskId, taskStatusActivities[activity].content);
}

export function formatTaskActivity(content: string): string {
  const activity = Object.values(taskStatusActivities).find((item) => item.content === content);
  return activity ? t(activity.key) : content;
}

export async function toggleCompletion(task: Task) {
  const completed = task.status !== 'completed';
  await upsertEntity('task', task.id, {
    status: completed ? 'completed' : 'todo',
    completedAt: completed ? new Date().toISOString() : null,
  });
  await logTaskStatusActivity(task.userId, task.id, completed ? 'completed' : 'reopened');
}
