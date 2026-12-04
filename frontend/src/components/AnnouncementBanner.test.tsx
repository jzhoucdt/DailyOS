import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useI18nStore } from '../i18n';
import type { Announcement } from '../lib/announcements';
import { AnnouncementBanner } from './AnnouncementBanner';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const storageKey = 'dailyos.announcements.dismissed';

const notice = (id: string, extra: Partial<Announcement> = {}): Announcement => ({
  id, title: `标题-${id}`, message: `内容-${id}`, level: 'info', starts_at: null, ends_at: null,
  is_active: true, dismissible: true, created_by: null, created_at: '2026-12-01T00:00:00Z', ...extra,
});

describe('AnnouncementBanner', () => {
  let container: HTMLElement;
  let root: Root;

  const mount = (items: Announcement[]) => act(async () => root.render(<AnnouncementBanner announcements={items} />));
  const closeButton = () => container.querySelector<HTMLButtonElement>(`button[aria-label='关闭']`);
  const click = (element: Element | null) => act(async () => { element?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    useI18nStore.getState().setLanguage('zh-CN');
    window.sessionStorage.clear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.sessionStorage.clear();
  });

  it('renders nothing without announcements', async () => {
    await mount([]);
    expect(container.textContent).toBe('');
  });

  it('renders info, warning and maintenance levels', async () => {
    await mount([notice('a', { level: 'info' }), notice('b', { level: 'warning' }), notice('c', { level: 'maintenance' })]);
    for (const level of ['info', 'warning', 'maintenance']) {
      expect(container.querySelector(`[data-level='${level}']`), level).not.toBeNull();
    }
    expect(container.textContent).toContain('标题-c');
    expect(container.textContent).toContain('内容-c');
  });

  it('dismisses a dismissible announcement and remembers it for the session', async () => {
    await mount([notice('a'), notice('b')]);
    expect(container.querySelectorAll(`button[aria-label='关闭']`)).toHaveLength(2);
    await click(closeButton());
    expect(container.textContent).not.toContain('标题-a');
    expect(container.textContent).toContain('标题-b');
    expect(window.sessionStorage.getItem(storageKey)).toContain('a');
    await act(async () => root.render(<div />));
    await mount([notice('a'), notice('b')]);
    expect(container.textContent).not.toContain('标题-a');
    expect(container.textContent).toContain('标题-b');
  });

  it('shows no close button for a non-dismissible announcement', async () => {
    window.sessionStorage.setItem(storageKey, JSON.stringify(['m']));
    await mount([notice('m', { dismissible: false, level: 'maintenance' })]);
    expect(container.textContent).toContain('标题-m');
    expect(closeButton()).toBeNull();
  });
});
