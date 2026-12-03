import { afterEach, describe, expect, it } from 'vitest';
import { filterSummary } from './TaskFilterBar';
import { defaultTaskFilter } from '../features/tasks/taskFilters';
import { useI18nStore } from '../i18n';

afterEach(() => useI18nStore.getState().setLanguage('system'));

describe('filter panel collapsed summary', () => {
  it('is empty for the default filter', () => {
    expect(filterSummary(defaultTaskFilter, [])).toEqual([]);
  });

  it('lists every non-default condition in display order', () => {
    const filter = { date: 'today', priority: 'high', tags: ['#工作', '#家'], list: 'inbox', status: 'completed' } as const;
    const state = { ...filter, tags: [...filter.tags] };
    useI18nStore.getState().setLanguage('zh-CN');
    expect(filterSummary(state, [])).toEqual(['已完成', '今天', '优先级高', '收集箱', '#工作', '#家']);
    useI18nStore.getState().setLanguage('en-US');
    expect(filterSummary(state, [])).toEqual(['Completed', 'Today', 'High priority', 'Inbox', '#工作', '#家']);
  });

  it('resolves custom list names', () => {
    const lists = [{ id: 'l1', name: '项目A', color: '#4772FA' }] as never;
    expect(filterSummary({ ...defaultTaskFilter, list: 'l1' }, lists)).toEqual(['项目A']);
  });
});
