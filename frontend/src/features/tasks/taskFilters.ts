import { t } from '../../i18n';
import type { Priority, Task } from '../../types';

export type DateFilter = 'all' | 'today' | 'tomorrow' | 'next7' | 'overdue' | 'none';
export type StatusFilter = 'todo' | 'completed' | 'abandoned';
export type PriorityFilter = 'all' | Priority;

export interface TaskFilterState {
  date: DateFilter;
  priority: PriorityFilter;
  tags: string[];
  list: string;
  status: StatusFilter;
}

export interface FilterDays { today: string; tomorrow: string; weekEnd: string }

export const defaultTaskFilter: TaskFilterState = { date: 'all', priority: 'all', tags: [], list: 'all', status: 'todo' };

export const dateChoices: { id: DateFilter; label: string }[] = [
  { id: 'all', get label() { return t('tasks.all'); } }, { id: 'today', get label() { return t('calendar.today'); } }, { id: 'tomorrow', get label() { return t('calendar.tomorrow'); } },
  { id: 'next7', get label() { return t('tasks.filterNextSevenDays'); } }, { id: 'overdue', get label() { return t('tasks.overdue'); } }, { id: 'none', get label() { return t('tasks.noDate'); } },
];
export const priorityChoices: { id: PriorityFilter; label: string }[] = [
  { id: 'all', get label() { return t('tasks.all'); } }, { id: 'high', get label() { return t('tasks.high'); } }, { id: 'medium', get label() { return t('tasks.medium'); } },
  { id: 'low', get label() { return t('tasks.low'); } }, { id: 'none', get label() { return t('tasks.none'); } },
];
export const statusChoices: { id: StatusFilter; label: string }[] = [
  { id: 'todo', get label() { return t('tasks.incomplete'); } }, { id: 'completed', get label() { return t('tasks.completed'); } }, { id: 'abandoned', get label() { return t('tasks.abandoned'); } },
];

export function isFilterActive(filter: TaskFilterState): boolean {
  return filter.date !== 'all' || filter.priority !== 'all' || filter.tags.length > 0 || filter.list !== 'all' || filter.status !== 'todo';
}

function matchesDate(due: string, date: DateFilter, { today, tomorrow, weekEnd }: FilterDays): boolean {
  switch (date) {
    case 'today': return due === today;
    case 'tomorrow': return due === tomorrow;
    case 'next7': return Boolean(due) && due >= today && due <= weekEnd;
    case 'overdue': return Boolean(due) && due < today;
    case 'none': return !due;
    default: return true;
  }
}

function matchesStatus(task: Task, status: StatusFilter): boolean {
  const abandoned = task.status === 'abandoned';
  if (status === 'abandoned') return abandoned;
  if (status === 'completed') return task.completed && !abandoned;
  return !task.completed && !abandoned;
}

export function applyTaskFilter(tasks: Task[], filter: TaskFilterState, days: FilterDays): Task[] {
  return tasks.filter((task) => matchesStatus(task, filter.status)
    && matchesDate(task.dueDate, filter.date, days)
    && (filter.priority === 'all' || task.priority === filter.priority)
    && filter.tags.every((tag) => task.tags.includes(tag))
    && (filter.list === 'all' || task.listId === filter.list));
}
