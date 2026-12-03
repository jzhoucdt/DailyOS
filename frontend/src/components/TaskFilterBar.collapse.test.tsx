import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TaskFilterBar } from './TaskFilterBar';
import { useI18nStore } from '../i18n';
import { defaultTaskFilter } from '../features/tasks/taskFilters';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('collapsible filter panel', () => {
  beforeEach(() => useI18nStore.getState().setLanguage('zh-CN'));
  afterEach(() => useI18nStore.getState().setLanguage('system'));

  it('starts collapsed with a one-line summary and expands/collapses on toggle', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<TaskFilterBar filter={{ ...defaultTaskFilter, tags: ['#a'] }} onChange={() => {}} tagLabels={['#a', '#b']} lists={[]} matchCount={7} />);
    });
    expect(host.querySelector('[aria-pressed]')).toBeNull();
    expect(host.textContent).toContain('共 7 项');
    expect(host.querySelectorAll('[data-summary-chip]').length).toBe(1);
    const toggle = host.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { toggle.click(); });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelectorAll('[aria-pressed]').length).toBeGreaterThan(5);
    await act(async () => { toggle.click(); });
    expect(host.querySelector('[aria-pressed]')).toBeNull();
    await act(async () => { root.unmount(); });
    host.remove();
  });
});
