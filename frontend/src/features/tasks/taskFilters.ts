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
  { id: 'all', label: '全部' }, { id: 'today', label: '今天' }, { id: 'tomorrow', label: '明天' },
  { id: 'next7', label: '最近7天' }, { id: 'overdue', label: '已过期' }, { id: 'none', label: '无日期' },
];
export const priorityChoices: { id: PriorityFilter; label: string }[] = [
  { id: 'all', label: '全部' }, { id: 'high', label: '高' }, { id: 'medium', label: '中' },
  { id: 'low', label: '低' }, { id: 'none', label: '无' },
];
export const statusChoices: { id: StatusFilter; label: string }[] = [
  { id: 'todo', label: '未完成' }, { id: 'completed', label: '已完成' }, { id: 'abandoned', label: '已放弃' },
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
