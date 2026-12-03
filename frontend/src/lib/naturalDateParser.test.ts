import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore } from '../i18n';
import { parseNaturalInput } from './naturalDateParser';

afterEach(() => useI18nStore.getState().setLanguage('system'));

const now = new Date(2026, 11, 2, 11);

describe('quick-add natural dates', () => {
  it.each([
    ['Read today', '2026-12-02', 'Today'],
    ['Read TOMORROW', '2026-12-03', 'Tomorrow'],
    ['Read next   week', '2026-12-09', 'Next week'],
  ])('recognizes %s in English', (input, date, label) => {
    useI18nStore.getState().setLanguage('en-US');
    expect(parseNaturalInput(input, now)).toMatchObject({ title: 'Read', date, label });
  });

  it('retains Chinese recurrence parsing and translates its preview in either locale', () => {
    useI18nStore.getState().setLanguage('zh-CN');
    expect(parseNaturalInput('晨跑 每周一 08:30', now)).toEqual({
      title: '晨跑', date: '2026-12-07', startTime: '08:30', rrule: { freq: 'weekly', interval: 1, byday: ['MO'] },
      label: '每周一 08:30 · 重复',
    });
    useI18nStore.getState().setLanguage('en-US');
    expect(parseNaturalInput('晨跑 每周一 08:30', now)?.label).toBe('Every Monday 08:30 · Repeats');
  });

  it('leaves longer words containing an English keyword untouched', () => {
    expect(parseNaturalInput('Read Tomorrowland news', now)).toBeNull();
  });
});
