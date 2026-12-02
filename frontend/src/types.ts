import type { HabitSchedule } from './features/habits/habitSchedule';

export type NavTab = 'tasks' | 'calendar' | 'focus' | 'habits' | 'stats' | 'filters' | 'widgets' | 'settings';

export type PlatformMode = 'desktop' | 'mobile';

export type SmartListId = 'inbox' | 'today' | 'next7' | 'filter';

export type ListId = string;

export type Priority = 'high' | 'medium' | 'low' | 'none';

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
}

export interface TaskComment {
  id: string;
  author: string;
  content: string;
  timestamp: string;
  type: 'note' | 'activity' | 'ai-extract';
}

export interface TaskAttachment {
  id: string;
  name: string;
  type: 'image' | 'pdf' | 'doc';
  size: string;
  url?: string;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  status?: 'todo' | 'completed' | 'abandoned';
  priority: Priority;
  listId: string;
  dueDate: string; // e.g., '2026-12-02'
  dueLabel: string; // e.g., '今天 · 18:00'
  lunarTag: string; // e.g., '周三 · 农历十月廿二 · 法定工作日'
  tags: string[];
  subtasks: Subtask[];
  comments: TaskComment[];
  attachments: TaskAttachment[];
  rrule?: Record<string, unknown> | null;
  reminderOffsets?: number[];
  estimatedPomodoros?: number;
  completedPomodoros?: number;
}

export interface CustomList {
  id: string;
  name: string;
  color: string;
  description: string;
}

export type CalendarColorMode = 'tag' | 'list';

export interface Timeblock {
  id: string;
  title: string;
  dayIndex: number; // 0 = Mon, 1 = Tue, 2 = Wed (Today), 3 = Thu, 4 = Fri, 5 = Sat, 6 = Sun
  startHour: number; // e.g., 9 or 9.5
  durationHours: number; // e.g., 2
  listId: 'academic' | 'dev' | 'life';
  tag: string; // e.g., '#课程', '#论文实验', '#系统开发', '#组会', '#健身'
  color: string; // fallback / list color
  customColor?: string; // optional per-block custom color override
  customOpacity?: number; // optional per-block opacity override (25..100)
  location?: string;
  linkedTaskId?: string;
}

export interface CalendarDayCell {
  dateStr: string;
  dayNum: number;
  lunar: string;
  isCurrentMonth: boolean;
  isToday?: boolean;
  badge?: '休' | '班';
  festival?: string;
  events: { title: string; color: string }[];
}

export interface Habit {
  id: string;
  name: string;
  category: string;
  targetLabel: string;
  color: string;
  streak: number;
  bestStreak: number;
  weekHistory: boolean[]; // 7 days: Mon -> Sun (index 2 is Today Wed, or last 7 days ending today)
  completedToday: boolean;
  targetCount?: number;
  reminderTime?: string | null;
  icon?: string | null;
  archived?: boolean;
  schedule?: HabitSchedule;
  note: string;
}

export interface FocusLog {
  id: string;
  taskTitle: string;
  taskId?: string;
  durationMinutes: number;
  mode: 'pomodoro' | 'stopwatch';
  timestamp: string;
  note?: string;
}

export interface DailyFocusStat {
  day: string;
  date: string;
  minutes: number;
  sessions: number;
}
