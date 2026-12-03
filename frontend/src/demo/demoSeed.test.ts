import { describe, expect, it } from 'vitest';
import { createDemoSeed, DEMO_USER_ID } from './demoSeed';

const afternoon = new Date(2031, 11, 31, 16, 45);

describe('createDemoSeed', () => {
  it('localizes sample content while retaining references and workflow tags', () => {
    const english = createDemoSeed('en-US', afternoon);
    const chinese = createDemoSeed('zh-CN', afternoon);

    expect(english.userProfile[0]).toMatchObject({ id: DEMO_USER_ID, nickname: 'DailyOS Demo' });
    expect(chinese.userProfile[0]?.nickname).toBe('DailyOS 演示');
    expect(english.task[0]?.title).toBe('Morning Deep Work');
    expect(chinese.task[0]?.title).toBe('晨间深度工作');
    expect(chinese.project[1]?.name).toBe('产品与工程');
    expect(chinese.habit[0]?.name).toBe('规划今天');
    expect(chinese.smartFilter.map(({ name }) => name)).toEqual(['今日聚焦', 'AI 与 MCP 任务']);
    expect(chinese.task.map(({ id }) => id)).toEqual(english.task.map(({ id }) => id));
    expect(english.project.some(({ isFolder, id }) => isFolder && english.project.some(({ parentId }) => parentId === id))).toBe(true);
    expect(english.subtask.every(({ taskId }) => english.task.some(({ id }) => taskId === id))).toBe(true);
    const workflow = english.task.find(({ title }) => title === 'AI/MCP Schedule Review');
    expect(english.tag.filter(({ id }) => workflow?.tagIds.includes(id)).map(({ name }) => name)).toEqual(['mcp', 'ai-scheduled']);
  });

  it('places time blocks and due dates on local days across a year boundary', () => {
    const seed = createDemoSeed('en-US', afternoon);
    expect(seed.task.filter(({ startAt }) => startAt && new Date(startAt).getDate() === 31)).toHaveLength(6);
    expect(seed.task[0]).toMatchObject({
      startAt: new Date(2031, 11, 31, 9).toISOString(),
      endAt: new Date(2031, 11, 31, 10, 15).toISOString(),
      isAllDay: false,
    });
    expect(seed.task.find(({ title }) => title === 'Draft three scheduling prompts')).toMatchObject({
      startAt: null,
      dueAt: new Date(2032, 0, 1).toISOString(),
      isAllDay: true,
    });
    expect(seed.task.filter(({ status }) => status === 'completed')).toHaveLength(3);

    const nextYear = createDemoSeed('en-US', new Date(2032, 0, 1, 0, 5));
    expect(nextYear.task[0]?.startAt).toBe(new Date(2032, 0, 1, 9).toISOString());
    expect(nextYear.habitCheckin.some(({ checkinDate }) => checkinDate === '2032-01-01')).toBe(true);
  });

  it('seeds consecutive habit check-ins, partial progress, and recent focus records', () => {
    const seed = createDemoSeed('en-US', afternoon);
    const planDates = seed.habitCheckin.filter(({ habitId }) => habitId === seed.habit[0]?.id).map(({ checkinDate }) => checkinDate);
    expect(planDates.slice(-4)).toEqual(['2031-12-28', '2031-12-29', '2031-12-30', '2031-12-31']);
    const today = seed.habitCheckin.filter(({ checkinDate }) => checkinDate === '2031-12-31');
    expect(today.map(({ count }) => count)).toEqual([1, 2]);
    expect(today.every(({ habitId }) => habitId !== seed.habit[2]?.id)).toBe(true);
    expect(seed.focusSession.filter(({ endedAt }) => endedAt && new Date(endedAt).getDate() === 31)).toHaveLength(2);
    expect(new Set(seed.focusSession.map(({ endedAt }) => endedAt && new Date(endedAt).getDate())).size).toBeGreaterThan(4);
    expect(seed.focusSession.every(({ endedAt, taskId, actualSeconds }) =>
      endedAt && new Date(endedAt) <= afternoon && seed.task.some(({ id }) => taskId === id) && actualSeconds >= 60)).toBe(true);
  });

  it.each(['en-US', 'zh-CN'] as const)('uses synthetic IDs and contains no contact information in %s', (locale) => {
    const seed = createDemoSeed(locale, afternoon);
    const json = JSON.stringify(seed);
    expect(json).not.toMatch(/@|https?:\/\/|\b(?:www\.)|\+\d{8,}/i);
    expect(seed.userProfile[0]?.phoneE164).toBe('');
    expect(Object.values(seed).flat().every(({ id }) => id === DEMO_USER_ID || id.startsWith('demo-'))).toBe(true);
  });
});
