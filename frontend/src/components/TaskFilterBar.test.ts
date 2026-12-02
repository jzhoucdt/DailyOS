import { describe, expect, it } from 'vitest';
import { filterSummary } from './TaskFilterBar';
import { defaultTaskFilter } from '../features/tasks/taskFilters';

describe('filter panel collapsed summary', () => {
  it('is empty for the default filter', () => {
    expect(filterSummary(defaultTaskFilter, [])).toEqual([]);
  });

  it('lists every non-default condition in display order', () => {
    const chips = filterSummary({ date: 'today', priority: 'high', tags: ['#工作', '#家'], list: 'inbox', status: 'completed' }, []);
    expect(chips).toEqual(['已完成', '今天', '优先级高', '收集箱', '#工作', '#家']);
  });

  it('resolves custom list names', () => {
    const lists = [{ id: 'l1', name: '项目A', color: '#4772FA' }] as never;
    expect(filterSummary({ ...defaultTaskFilter, list: 'l1' }, lists)).toEqual(['项目A']);
  });
});
