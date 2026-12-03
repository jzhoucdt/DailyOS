import { t } from './i18n';
import { useState } from 'react';
import { apiClient, db, describeError, syncEngine, useEntities, useUserId } from './runtime';
import { currentDate, logTaskStatusActivity, nextSortOrder, tagLabel, taskDraft } from './features/tasks/taskData';
import { emptyTaskRange, rescheduleTaskDay, timingPatch } from './features/tasks/taskTiming';
import { dayKey, habitCheckin, habitView, priorities, recentDays, toTaskView } from './utils/viewData';
import { encodeSchedule, type HabitSchedule } from './features/habits/habitSchedule';
import type { DateTimeRangeValue } from './components/DateTimeRangeSheet';
import type { ProjectPlacement } from './components/ProjectFormDialog';
import { isDemoMode } from './demo/demoMode';
import type { Habit, Task } from './types';
import type { SyncEntities, SyncEntityType, Task as TaskRecord } from './types/domain';

export function useWorkspaceData(now: Date) {
  const userId = useUserId();
  const database = db;
  const sync = syncEngine;
  const workspace = apiClient.getWorkspaceKey();
  function upsertEntity<T extends SyncEntityType>(entityType: T, entityId: string, patch: Partial<SyncEntities[T]>) {
    return sync.enqueueMutation({ entityType, entityId, op: 'upsert', payload: { ...patch, userId } });
  }
  function deleteEntity<T extends SyncEntityType>(entityType: T, entityId: string) {
    return sync.enqueueMutation({ entityType, entityId, op: 'delete' });
  }
  const records = useEntities('task').sort((a, b) => a.sortOrder - b.sortOrder);
  const projects = useEntities('project').sort((a, b) => a.sortOrder - b.sortOrder);
  const tags = useEntities('tag');
  const subtasks = useEntities('subtask');
  const comments = useEntities('taskComment');
  const attachments = useEntities('attachment');
  const filters = useEntities('smartFilter');
  const allHabitRecords = useEntities('habit').sort((a, b) => a.sortOrder - b.sortOrder);
  const habitRecords = allHabitRecords.filter((habit) => !habit.archivedAt);
  const checkins = useEntities('habitCheckin');
  const [notice, setNotice] = useState('');
  const habitDays = recentDays(now, 7);
  const habits = habitRecords.map((habit) => habitView(habit, checkins, habitDays));
  const allHabits = allHabitRecords.map((habit) => habitView(habit, checkins, habitDays));
  const tasks = records.map((task) => toTaskView(task, tags, subtasks, comments, attachments, now));
  const customLists = projects.map(({ id, name, colorHex }) => ({ id, name, color: colorHex ?? '#5E8BC7', description: '' }));
  const tagColors = Object.fromEntries(tags.filter(({ colorHex }) => colorHex).map(({ name, colorHex }) => [tagLabel(name), colorHex!]));

  function report(error: unknown) {
    setNotice(describeError(error));
  }

  async function resolveTagIds(labels: string[]): Promise<string[]> {
    const current = await database.tags.toArray();
    const ids: string[] = [];
    for (const label of labels) {
      const name = label.replace(/^#+/, '').trim();
      if (!name) continue;
      const existing = current.find((tag) => !tag.deletedAt && tagLabel(tag.name).toLowerCase() === tagLabel(name).toLowerCase());
      const tagId = existing?.id ?? crypto.randomUUID();
      if (ids.includes(tagId)) continue;
      if (!existing) await upsertEntity('tag', tagId, { name, colorHex: null, opacity: 1, sortOrder: nextSortOrder(current) + ids.length });
      ids.push(tagId);
    }
    return ids;
  }

  async function addTask(task: Omit<Task, 'id'>, schedule?: DateTimeRangeValue): Promise<string> {
    const id = crypto.randomUUID();
    const tagIds: string[] = [];
    for (const label of task.tags) {
      const name = label.replace(/^#+/, '').trim();
      if (!name) continue;
      const existing = tags.find((tag) => tagLabel(tag.name).toLowerCase() === tagLabel(name).toLowerCase());
      const tagId = existing?.id ?? crypto.randomUUID();
      if (tagIds.includes(tagId)) continue;
      if (!existing) await upsertEntity('tag', tagId, { name, colorHex: null, opacity: 1, sortOrder: nextSortOrder(tags) + tagIds.length });
      tagIds.push(tagId);
    }
    await upsertEntity('task', id, {
      ...taskDraft(userId, task.title.trim(), task.listId === 'inbox' ? null : task.listId,
        priorities.indexOf(task.priority) as TaskRecord['priority'], task.dueDate, tagIds, nextSortOrder(records)),
      content: task.description || null,
      ...timingPatch(schedule ?? { ...emptyTaskRange, date: task.dueDate }, 'create'),
    });
    return id;
  }

  async function toggleTask(id: string, completed?: boolean) {
    const task = await database.tasks.get(id);
    if (!task || task.userId !== userId || task.deletedAt) return;
    const done = completed ?? task.status !== 'completed';
    if (task.status === 'abandoned' && !done) { await setAbandoned(id, false); return; }
    if (done === (task.status === 'completed')) return;
    await upsertEntity('task', id, { status: done ? 'completed' : 'todo', completedAt: done ? new Date().toISOString() : null });
    await logTaskStatusActivity(userId, id, done ? 'completed' : 'reopened').catch(report);
  }

  async function setAbandoned(id: string, abandoned: boolean) {
    const task = await database.tasks.get(id);
    if (!task || task.userId !== userId || task.deletedAt) return;
    const next = abandoned ? 'abandoned' : 'todo';
    if (task.status === next) return;
    await upsertEntity('task', id, { status: next, completedAt: null });
    await logTaskStatusActivity(userId, id, abandoned ? 'abandoned' : 'restored').catch(report);
  }

  const abandonTask = (id: string) => setAbandoned(id, true);
  const reopenTask = (id: string) => setAbandoned(id, false);

  async function updateTask(id: string, patch: Partial<Task>, schedule?: DateTimeRangeValue, scheduleKind?: 'due' | 'block') {
    const current = await database.tasks.get(id);
    if (!current || current.userId !== userId || current.deletedAt) return;
    const tagIds = patch.tags ? await resolveTagIds(patch.tags) : undefined;
    const update: Partial<TaskRecord> = {
      ...(patch.title?.trim() && patch.title.trim() !== current.title ? { title: patch.title.trim() } : {}),
      ...(patch.description !== undefined && patch.description !== (current.content ?? '') ? { content: patch.description || null } : {}),
      ...(patch.priority === undefined ? {} : { priority: priorities.indexOf(patch.priority) as TaskRecord['priority'] }),
      ...(patch.listId === undefined ? {} : { projectId: patch.listId === 'inbox' ? null : patch.listId }),
      ...(tagIds ? { tagIds } : {}),
      ...(schedule ? timingPatch(schedule, scheduleKind ?? 'due', current) : {}),
    };
    if (Object.keys(update).length) await upsertEntity('task', id, update);
    if (patch.completed !== undefined) await toggleTask(id, patch.completed);
    if (patch.status === 'abandoned') await abandonTask(id);
    else if (patch.status === 'todo') await reopenTask(id);
    if (patch.subtasks) {
      const existing = subtasks.filter((row) => row.taskId === id);
      for (const row of existing) {
        if (!patch.subtasks.some((item) => item.id === row.id)) await deleteEntity('subtask', row.id);
      }
      for (const [sortOrder, item] of patch.subtasks.entries()) {
        const row = existing.find((entry) => entry.id === item.id);
        if (!row || row.title !== item.title || row.isCompleted !== item.completed || row.sortOrder !== sortOrder) {
          await upsertEntity('subtask', row?.id ?? crypto.randomUUID(), { taskId: id, title: item.title, isCompleted: item.completed, sortOrder });
        }
      }
    }
    if (patch.comments) {
      for (const item of patch.comments) {
        if (!comments.some((row) => row.id === item.id)) {
          await upsertEntity('taskComment', crypto.randomUUID(), { taskId: id, content: item.content, kind: 'comment' });
        }
      }
    }
  }

  async function rescheduleTasks(ids: string[]) {
    const today = currentDate();
    const changes: { original: TaskRecord; patch: Partial<TaskRecord> }[] = [];
    try {
      for (const id of ids) {
        const original = await database.tasks.get(id);
        if (original?.userId !== userId || original.deletedAt || original.status !== 'todo') continue;
        const patch = rescheduleTaskDay(original, today);
        await upsertEntity('task', id, patch);
        changes.push({ original, patch });
      }
    } catch (error) {
      if (!changes.length) throw error;
      report(error);
    }
    return {
      count: changes.length,
      undo: async () => {
        for (const { original, patch } of changes) {
          const current = await database.tasks.get(original.id);
          if (!current || current.deletedAt || current.startAt !== patch.startAt || current.endAt !== patch.endAt || current.dueAt !== patch.dueAt) continue;
          await upsertEntity('task', original.id, { startAt: original.startAt, endAt: original.endAt, dueAt: original.dueAt });
        }
      },
    };
  }

  async function uploadAttachments(taskId: string, files: File[]) {
    await database.taskAttachmentUploads.bulkPut(files.map((file) => ({
      id: crypto.randomUUID(), userId, taskId, file, filename: file.name, createdAt: new Date().toISOString(),
    })));
    if (isDemoMode() || navigator.onLine) void sync.refreshSnapshot().catch(() => undefined);
  }

  async function openAttachment(_taskId: string, attachmentId: string) {
    const attachment = attachments.find(({ id }) => id === attachmentId);
    if (!attachment || workspace !== apiClient.getWorkspaceKey()) return;
    const blob = await apiClient.requestBlob(`/files/${encodeURIComponent(attachment.id)}`);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = attachment.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  async function upsertTag(name: string, colorHex: string | null, tagId?: string) {
    const clean = name.replace(/^#+/, '').trim();
    if (!clean) throw new Error(t('workspace.tagNameRequired'));
    const key = tagLabel(clean).toLowerCase();
    if (tagId) {
      if (!tags.some((tag) => tag.id === tagId)) throw new Error(t('workspace.tagMissing'));
      if (tags.some((tag) => tag.id !== tagId && tagLabel(tag.name).toLowerCase() === key)) throw new Error(t('workspace.tagDuplicate'));
      await upsertEntity('tag', tagId, { name: clean, colorHex });
      return tagId;
    }
    const existing = tags.find((tag) => tagLabel(tag.name).toLowerCase() === key);
    const id = existing?.id ?? crypto.randomUUID();
    await upsertEntity('tag', id, existing ? { colorHex } : { name: clean, colorHex, opacity: 1, sortOrder: nextSortOrder(tags) });
    return id;
  }

  /** Soft-deletes the tag (tombstone syncs) and strips it from tasks; tasks themselves are kept. */
  async function deleteTag(tagId: string) {
    const rows = await database.tasks.toArray();
    for (const task of rows) {
      if (task.userId !== userId || task.deletedAt || !task.tagIds.includes(tagId)) continue;
      await upsertEntity('task', task.id, { tagIds: task.tagIds.filter((id) => id !== tagId) });
    }
    await deleteEntity('tag', tagId);
  }

  async function upsertProject(name: string, colorHex: string, projectId?: string, placement?: ProjectPlacement) {
    const clean = name.trim();
    if (!clean) throw new Error(t('workspace.listNameRequired'));
    if (projectId) {
      if (!projects.some((project) => project.id === projectId)) throw new Error(t('workspace.listMissing'));
      await upsertEntity('project', projectId, { name: clean, colorHex, ...placement });
      return projectId;
    }
    const id = crypto.randomUUID();
    await upsertEntity('project', id, { name: clean, parentId: null, colorHex, icon: null, sortOrder: nextSortOrder(projects), isFolder: false, ...placement });
    return id;
  }

  /** Soft-deletes the project (tombstone syncs); its tasks move to the Inbox and subprojects move up one level. */
  async function deleteProject(projectId: string) {
    const target = projects.find((project) => project.id === projectId);
    if (!target) return;
    const rows = await database.tasks.toArray();
    for (const task of rows) {
      if (task.userId !== userId || task.deletedAt || task.projectId !== projectId) continue;
      await upsertEntity('task', task.id, { projectId: null });
    }
    for (const child of projects) {
      if (child.parentId === projectId) await upsertEntity('project', child.id, { parentId: target.parentId });
    }
    await deleteEntity('project', projectId);
  }

  /** Persists the drag-and-drop order by rewriting `sortOrder` for rows whose position changed. */
  async function reorderProjects(orderedIds: string[]) {
    for (const [sortOrder, id] of orderedIds.entries()) {
      const project = projects.find((item) => item.id === id);
      if (project && project.sortOrder !== sortOrder) await upsertEntity('project', id, { sortOrder });
    }
  }

  async function toggleHabit(id: string, index: number) {
    const habit = habitRecords.find((item) => item.id === id);
    const date = habitDays[index];
    if (!habit || !date) return;
    const key = dayKey(date);
    const existing = checkins.find((item) => item.habitId === id && item.checkinDate === key);
    const view = habits.find((item) => item.id === id);
    const today = index === habitDays.length - 1;
    if (today && view?.completedToday && !existing?.count) return;
    const row = await habitCheckin(habit, key, existing);
    const count = today && !view?.completedToday ? (existing?.count ?? 0) + 1 : existing?.count ? 0 : 1;
    await upsertEntity('habitCheckin', row.id, { ...row, count });
  }

  /** Toggles one calendar day's check-in. Today steps toward the daily target; other days flip on/off. */
  async function toggleHabitDate(id: string, date: string) {
    const habit = allHabitRecords.find((item) => item.id === id);
    const today = dayKey(habitDays[habitDays.length - 1] ?? now);
    if (!habit || date > today) return;
    const existing = checkins.find((item) => item.habitId === id && item.checkinDate === date);
    const target = habit.frequency?.type === 'weekly' ? 1 : Math.max(1, habit.targetCount);
    const current = existing?.count ?? 0;
    const count = date === today ? (current < target ? current + 1 : 0) : (current > 0 ? 0 : target);
    const row = await habitCheckin(habit, date, existing);
    await upsertEntity('habitCheckin', row.id, { ...row, count });
  }

  async function saveHabit(input: { id?: string; name: string; category: string; color: string; schedule: HabitSchedule; targetCount: number; reminderTime: string | null }) {
    const name = input.name.trim();
    if (!name) throw new Error(t('workspace.habitNameRequired'));
    const previous = input.id ? allHabitRecords.find((item) => item.id === input.id) : undefined;
    const body = {
      name, colorHex: input.color,
      frequency: encodeSchedule(input.schedule, previous?.frequency, input.category.trim() || undefined),
      targetCount: Math.min(20, Math.max(1, Math.round(input.targetCount))),
      reminderTime: input.reminderTime || null,
    };
    const id = previous?.id ?? crypto.randomUUID();
    await upsertEntity('habit', id, previous ? body : { ...body, icon: 'sparkles', sortOrder: nextSortOrder(allHabitRecords), archivedAt: null });
    return id;
  }

  async function setHabitArchived(id: string, archived: boolean) {
    await upsertEntity('habit', id, { archivedAt: archived ? new Date().toISOString() : null });
  }

  async function removeHabit(id: string) {
    await deleteEntity('habit', id);
  }

  async function addHabit(habit: Omit<Habit, 'id'>) {
    const count = habit.targetCount ?? (Number(habit.targetLabel.match(/\d+/)?.[0]) || 1);
    const frequency = habit.schedule
      ? encodeSchedule(habit.schedule, undefined, habit.category)
      : { type: /周|\bweek(?:ly)?\b/i.test(habit.targetLabel) ? 'weekly' : 'daily', category: habit.category };
    await upsertEntity('habit', crypto.randomUUID(), {
      name: habit.name, colorHex: habit.color, icon: 'sparkles', frequency,
      targetCount: Math.min(100, count), reminderTime: null, sortOrder: nextSortOrder(habitRecords), archivedAt: null,
    });
  }

  return {
    records, projects, tags, tasks, customLists, tagColors, filters, habits, allHabits, habitDays, checkins, notice, setNotice, report,
    addTask, upsertTag, deleteTag, upsertProject, deleteProject, reorderProjects, toggleTask, abandonTask, reopenTask, updateTask, rescheduleTasks, uploadAttachments, openAttachment, toggleHabit, addHabit, toggleHabitDate, saveHabit, setHabitArchived, removeHabit,
  };
}
