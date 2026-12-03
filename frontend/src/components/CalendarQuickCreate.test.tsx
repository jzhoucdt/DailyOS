import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DateTimeRangeValue } from './DateTimeRangeSheet';
import { CalendarQuickCreate } from './CalendarQuickCreate';
import { useI18nStore } from '../i18n';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const baseValue: DateTimeRangeValue = {
  date: '2026-12-01', startTime: '09:00', endTime: '10:00', reminderOffsets: [], rrule: null,
};

describe('CalendarQuickCreate reminders', () => {
  let container: HTMLElement;
  let root: Root;
  let captured: { task: unknown; schedule?: DateTimeRangeValue }[];

  async function render(value: DateTimeRangeValue) {
    captured = [];
    function Harness() {
      return <CalendarQuickCreate
        value={value}
        customLists={[]}
        availableTags={[]}
        onAddTask={(task, schedule) => { captured.push({ task, schedule }); }}
        onClose={() => {}}
      />;
    }
    await act(async () => root.render(<Harness />));
  }

  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    useI18nStore.getState().setLanguage('system');
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
  });

  function chip(label: string): HTMLButtonElement {
    const match = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === label);
    expect(match).toBeDefined();
    return match!;
  }

  async function typeTitle(title: string) {
    const input = document.querySelector('input[aria-label="任务标题"]') as HTMLInputElement;
    expect(input).toBeDefined();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, title);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  async function submit() {
    const button = [...document.querySelectorAll<HTMLButtonElement>('button[type="submit"]')].find((item) => item.textContent?.trim() === '创建');
    expect(button).toBeDefined();
    await act(async () => { button!.click(); });
  }

  it('defaults to on-time + 5-minute reminders and shows the two-reminder summary', async () => {
    await render(baseValue);
    expect(chip('准时提醒').getAttribute('aria-pressed')).toBe('true');
    expect(chip('提前 5 分钟').getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('2 个提醒');
    await typeTitle('时间块任务');
    await submit();
    expect(captured).toHaveLength(1);
    expect(captured[0]?.schedule?.reminderOffsets).toEqual([0, 5]);
  });

  it('cancelling both reminders submits an explicit empty array instead of dropping the field', async () => {
    await render(baseValue);
    await act(async () => { chip('准时提醒').click(); });
    await act(async () => { chip('提前 5 分钟').click(); });
    expect(chip('无提醒').getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('无提醒');
    await typeTitle('时间块任务');
    await submit();
    expect(captured).toHaveLength(1);
    expect(captured[0]?.schedule?.reminderOffsets).toEqual([]);
  });

  it('keeps an existing reminder selection instead of seeding defaults on top of it', async () => {
    await render({ ...baseValue, reminderOffsets: [15] });
    expect(chip('提前 15 分钟').getAttribute('aria-pressed')).toBe('true');
    expect(chip('准时提醒').getAttribute('aria-pressed')).toBe('false');
    expect(chip('提前 5 分钟').getAttribute('aria-pressed')).toBe('false');
  });
});
