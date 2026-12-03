import { defaultSchedule, encodeSchedule, toDateKey, type HabitSection } from '../features/habits/habitSchedule';
import type { ResolvedLocale } from '../i18n/types';
import type { FocusSession, Habit, HabitCheckin, Project, SmartFilter, SyncEntities, SyncEntityType, Tag, Task } from '../types/domain';

export const DEMO_USER_ID = 'dailyos-demo-user';
export const DEMO_EMAIL = 'demo@dailyos.app';

export type DemoSeed = { [K in SyncEntityType]: SyncEntities[K][] };

type Localized = readonly [english: string, chinese: string];
type ProjectKey = 'work' | 'product' | 'workflows' | 'personal' | 'reading';
type TagKey = 'deep-work' | 'mcp' | 'ai-scheduled' | 'design' | 'wellbeing' | 'reading';

interface SeedTask {
  key: string;
  title: Localized;
  project?: ProjectKey;
  priority?: Task['priority'];
  tags?: readonly TagKey[];
  day?: number;
  block?: readonly [startMinute: number, endMinute: number];
  completed?: boolean;
  description?: Localized;
  subtasks?: readonly { title: Localized; done?: boolean }[];
}

const projects: readonly {
  key: ProjectKey; name: Localized; color: string; folder?: boolean; parent?: ProjectKey;
}[] = [
  { key: 'work', name: ['Studio', '工作室'], color: '#496FB3', folder: true },
  { key: 'product', name: ['Product & Engineering', '产品与工程'], color: '#496FB3', parent: 'work' },
  { key: 'workflows', name: ['AI & MCP Workflows', 'AI 与 MCP 工作流'], color: '#087E8B', parent: 'work' },
  { key: 'personal', name: ['Personal Growth', '个人成长'], color: '#CA6440' },
  { key: 'reading', name: ['Reading List', '阅读清单'], color: '#6F5CA8' },
];

const tags: readonly { key: TagKey; name: Localized; color: string }[] = [
  { key: 'deep-work', name: ['deep-work', '深度工作'], color: '#517DC2' },
  { key: 'mcp', name: ['mcp', 'mcp'], color: '#0F8D83' },
  { key: 'ai-scheduled', name: ['ai-scheduled', 'ai-scheduled'], color: '#8054BA' },
  { key: 'design', name: ['design', '设计'], color: '#C9517A' },
  { key: 'wellbeing', name: ['wellbeing', '健康'], color: '#289677' },
  { key: 'reading', name: ['reading', '阅读'], color: '#AF772E' },
];

const tasks: readonly SeedTask[] = [
  {
    key: 'morning', title: ['Morning Deep Work', '晨间深度工作'], project: 'product', priority: 3, day: 0,
    block: [9 * 60, 10 * 60 + 15], tags: ['deep-work'],
    description: ['Prepare the calendar interaction prototype for review.', '准备日历交互原型，供团队评审。'],
    subtasks: [
      { title: ['Sketch the drag and resize states', '绘制拖动与调整时长的交互状态'], done: true },
      { title: ['Review all-day task behavior', '检查全天任务的交互'] },
      { title: ['Record a short walkthrough', '录制简短的操作演示'] },
    ],
  },
  {
    key: 'schedule-review', title: ['AI/MCP Schedule Review', 'AI/MCP 日程复核'], project: 'workflows', priority: 3, day: 0,
    block: [10 * 60 + 45, 11 * 60 + 20], tags: ['mcp', 'ai-scheduled'],
    description: [
      'Review the time blocks drafted through MCP. Confirm priorities and leave a buffer before meetings.',
      '复核通过 MCP 拟定的时间块，确认优先级，并在会前预留缓冲时间。',
    ],
    subtasks: [
      { title: ['Check suggested blocks against deadlines', '核对建议时间块与截止日期'], done: true },
      { title: ['Move the draft that overlaps design review', '调整与设计评审重叠的草案'] },
    ],
  },
  {
    key: 'design-sync', title: ['Product Design Sync', '产品设计同步'], project: 'product', priority: 2, day: 0,
    block: [13 * 60 + 30, 14 * 60 + 15], tags: ['design'],
    description: ['Decide which empty states to prototype next.', '确定下一轮要制作原型的空白状态。'],
  },
  {
    key: 'focus-sprint', title: ['Afternoon Focus Sprint', '午后专注冲刺'], project: 'workflows', priority: 2, day: 0,
    block: [15 * 60, 16 * 60], tags: ['ai-scheduled', 'mcp', 'deep-work'],
    description: ['Try the scheduling workflow with a short, prioritized task list.', '用一份简短且已排序的任务清单试跑排程流程。'],
  },
  {
    key: 'evening-run', title: ['Evening Run', '傍晚慢跑'], project: 'personal', priority: 1, day: 0,
    block: [18 * 60 + 30, 19 * 60 + 5], tags: ['wellbeing'],
  },
  {
    key: 'evening-reading', title: ['Evening Reading', '睡前阅读'], project: 'reading', priority: 1, day: 0,
    block: [20 * 60 + 30, 21 * 60], tags: ['reading'],
  },
  { key: 'release-notes', title: ['Draft the release notes', '起草发布说明'], project: 'product', priority: 2, day: 0 },
  {
    key: 'workflow-prompts', title: ['Draft three scheduling prompts', '起草三个排程提示词'],
    project: 'workflows', priority: 2, day: 1, tags: ['mcp'],
  },
  {
    key: 'keyboard', title: ['Verify calendar keyboard controls', '验证日历键盘操作'], project: 'product',
    priority: 2, day: 3, tags: ['design'],
    subtasks: [
      { title: ['Tab through the editor fields', '用 Tab 键遍历编辑器字段'] },
      { title: ['Check focus after saving a block', '检查保存时间块后的焦点位置'] },
    ],
  },
  { key: 'reading-notes', title: ['Summarize last week’s reading notes', '整理上周阅读笔记'], project: 'reading', day: 4, tags: ['reading'] },
  {
    key: 'weekly-review', title: ['Review the week and choose three priorities', '回顾本周并选出三项优先事项'],
    project: 'personal', priority: 2, day: 5, tags: ['wellbeing'],
  },
  { key: 'inbox', title: ['Pick a theme for the next prototype', '为下一个原型选定主题'], priority: 1 },
  {
    key: 'calendar-audit', title: ['Audit the weekly calendar layout', '检查周视图布局'], project: 'product',
    priority: 2, day: -1, block: [10 * 60, 10 * 60 + 45], tags: ['design'], completed: true,
  },
  {
    key: 'schedule-pilot', title: ['Run the first MCP scheduling trial', '完成首次 MCP 排程试验'], project: 'workflows',
    priority: 2, day: -2, block: [14 * 60, 14 * 60 + 40], tags: ['mcp', 'ai-scheduled'], completed: true,
  },
  { key: 'finish-chapter', title: ['Finish the chapter on attention', '读完关于注意力的一章'], project: 'reading', day: -3, tags: ['reading'], completed: true },
];

const habits: readonly {
  key: string; name: Localized; category: Localized; section: HabitSection; icon: string; color: string;
  target: number; days: readonly number[]; today?: number;
}[] = [
  {
    key: 'plan', name: ['Plan the day', '规划今天'], category: ['Mindful work', '专注工作'], section: '上午',
    icon: 'sparkles', color: '#5279C3', target: 1, days: [-12, -11, -10, -8, -7, -6, -5, -4, -3, -2, -1], today: 1,
  },
  {
    key: 'water', name: ['Refill my water bottle', '给水杯续水'], category: ['Wellbeing', '健康生活'], section: '下午',
    icon: 'sparkles', color: '#178B92', target: 3, days: [-11, -10, -7, -6, -5, -3, -2, -1], today: 2,
  },
  {
    key: 'read', name: ['Read 20 minutes', '阅读 20 分钟'], category: ['Personal growth', '个人成长'], section: '晚上',
    icon: 'sparkles', color: '#97702C', target: 1, days: [-13, -11, -10, -9, -8, -4, -3, -2, -1],
  },
];

const focusHistory: readonly {
  task: string; day: number; end: number; minutes: number; mode?: FocusSession['mode'];
}[] = [
  { task: 'morning', day: 0, end: 9 * 60 + 25, minutes: 25 },
  { task: 'morning', day: 0, end: 9 * 60 + 55, minutes: 25 },
  { task: 'calendar-audit', day: -1, end: 10 * 60 + 45, minutes: 35, mode: 'stopwatch' },
  { task: 'release-notes', day: -1, end: 15 * 60 + 15, minutes: 25 },
  { task: 'schedule-pilot', day: -2, end: 14 * 60 + 25, minutes: 25 },
  { task: 'schedule-pilot', day: -2, end: 14 * 60 + 40, minutes: 12, mode: 'stopwatch' },
  { task: 'finish-chapter', day: -3, end: 20 * 60 + 30, minutes: 30, mode: 'stopwatch' },
  { task: 'keyboard', day: -5, end: 11 * 60 + 10, minutes: 25 },
  { task: 'workflow-prompts', day: -6, end: 16 * 60, minutes: 25 },
];

export function createDemoSeed(locale: ResolvedLocale, now = new Date()): DemoSeed {
  const localize = ([english, chinese]: Localized) => locale === 'zh-CN' ? chinese : english;
  const at = (day: number, minute = 0) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, 0, minute);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const createdAt = at(-14).toISOString();
  const base = (id: string, updatedAt = createdAt) => ({ id, version: 1, createdAt, updatedAt, deletedAt: null });
  const owned = (id: string, updatedAt?: string) => ({ ...base(id, updatedAt), userId: DEMO_USER_ID });
  const taskId = (key: string) => `demo-task-${key}`;
  const projectId = (key: ProjectKey) => `demo-project-${key}`;
  const tagId = (key: TagKey) => `demo-tag-${key}`;
  const habitId = (key: string) => `demo-habit-${key}`;
  const currentMinute = now.getHours() * 60 + now.getMinutes();

  return {
    userProfile: [{
      ...base(DEMO_USER_ID), phoneE164: '', nickname: localize(['DailyOS Demo', 'DailyOS 演示']),
      bio: localize(['A sample workspace for planning, habits, and focus.', '用于体验计划、习惯和专注功能的示例工作区。']),
      avatarFileId: null,
    }],
    userPreferences: [{
      ...owned(DEMO_USER_ID), theme: 'system', weekViewOpacity: 0.68, weekColorMode: 'tag',
      defaultPomodoroMin: 25, sleepModeEnabled: false, defaultShortBreakMin: 5, defaultLongBreakMin: 15,
      defaultLongBreakEvery: 4,
    }],
    project: projects.map(({ key, name, color, folder, parent }, sortOrder): Project => ({
      ...owned(projectId(key)), name: localize(name), parentId: parent ? projectId(parent) : null,
      colorHex: color, icon: null, sortOrder, isFolder: folder ?? false,
    })),
    tag: tags.map(({ key, name, color }, sortOrder): Tag => ({
      ...owned(tagId(key)), name: localize(name), colorHex: color, opacity: 1, sortOrder,
    })),
    task: tasks.map(({ key, title, project, priority, tags, day, block, completed, description }, sortOrder): Task => {
      const startAt = block && day !== undefined ? at(day, block[0]).toISOString() : null;
      const completedAt = completed && day !== undefined ? at(day, block?.[1] ?? 17 * 60).toISOString() : null;
      return {
        ...owned(taskId(key), completedAt ?? undefined),
        title: localize(title), projectId: project ? projectId(project) : null,
        priority: priority ?? 0, tagIds: tags?.map(tagId) ?? [], content: description ? localize(description) : null,
        sortOrder, status: completed ? 'completed' : 'todo', isAllDay: day !== undefined && !block,
        startAt, endAt: block && day !== undefined ? at(day, block[1]).toISOString() : null,
        dueAt: day !== undefined ? startAt ?? at(day).toISOString() : null, completedAt, timezone, rrule: null,
        reminderOffsets: [],
      };
    }),
    subtask: tasks.flatMap(({ key, subtasks }) => subtasks?.map(({ title, done }, sortOrder) => ({
      ...owned(`${taskId(key)}-step-${sortOrder + 1}`), taskId: taskId(key), title: localize(title),
      isCompleted: done ?? false, sortOrder,
    })) ?? []),
    taskComment: [{
      ...owned('demo-comment-schedule-review'), taskId: taskId('schedule-review'), kind: 'ai_note',
      content: localize([
        'Scheduling draft: two focus blocks fit around the design sync. Review them before confirming.',
        '排程草案：设计同步会前后各有一段可用于专注的时间，确认前请先复核。',
      ]),
    }],
    attachment: [],
    smartFilter: [
      { ...owned('demo-filter-today'), name: localize(["Today's Focus", '今日聚焦']), icon: null,
        colorHex: '#5279C3', query: { when: 'today', status: 'todo' }, sortOrder: 0 },
      { ...owned('demo-filter-mcp'), name: localize(['AI & MCP Workflow', 'AI 与 MCP 任务']), icon: null,
        colorHex: '#087E8B', query: { tagIds: [tagId('mcp')], status: 'todo' }, sortOrder: 1 },
    ] satisfies SmartFilter[],
    habit: habits.map(({ key, name, category, section, icon, color, target }, sortOrder): Habit => ({
      ...owned(habitId(key)), name: localize(name), icon, colorHex: color, sortOrder,
      frequency: encodeSchedule({ ...defaultSchedule, startDate: toDateKey(at(-14)), section }, null, localize(category)),
      targetCount: target, reminderTime: null, archivedAt: null,
    })),
    habitCheckin: habits.flatMap(({ key, target, days, today }) => (today ? [...days, 0] : days).map((day): HabitCheckin => {
      const checkinDate = toDateKey(at(day));
      const time = at(day, day === 0 ? Math.min(currentMinute, 9 * 60) : 9 * 60).toISOString();
      return {
        ...owned(`${habitId(key)}-${checkinDate}`, time), createdAt: time,
        habitId: habitId(key), checkinDate, timezone, count: day === 0 ? today ?? target : target, note: null,
      };
    })),
    focusSession: focusHistory.map(({ task, day, end, minutes, mode = 'pomodoro' }, index): FocusSession => {
      const elapsedToday = currentMinute - (index === 0 ? 30 : 0);
      const ended = at(day, day === 0 ? Math.max(0, Math.min(end, elapsedToday)) : end);
      const endedAt = ended.toISOString();
      const startedAt = new Date(ended.getTime() - minutes * 60_000).toISOString();
      return {
        ...owned(`demo-focus-${index + 1}`, endedAt), createdAt: startedAt, taskId: taskId(task),
        mode, status: 'completed', plannedMinutes: mode === 'pomodoro' ? minutes : null,
        actualSeconds: minutes * 60, note: null, startedAt, endedAt,
      };
    }),
  };
}
