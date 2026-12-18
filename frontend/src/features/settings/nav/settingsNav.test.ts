import { describe, expect, it, vi } from 'vitest';
import { SECTIONS, type SectionId, type SettingsEnv } from '../sections';
import {
  createNavState, getVisibleSections, groupSections, handleBack, resolveSelected, settingsNavReducer,
  type SettingsNavState,
} from './settingsNav';

const web: SettingsEnv = { isDesktop: false, isAndroid: false, notifySupported: true };
const webNoNotify: SettingsEnv = { isDesktop: false, isAndroid: false, notifySupported: false };
const desktop: SettingsEnv = { isDesktop: true, isAndroid: false, notifySupported: false };
const android: SettingsEnv = { isDesktop: false, isAndroid: true, notifySupported: true };

const ids = (env: SettingsEnv): SectionId[] => getVisibleSections(env).map((section) => section.id);
const state = (patch: Partial<SettingsNavState>): SettingsNavState => ({ selected: null, isWide: false, ...patch });

describe('getVisibleSections (T9)', () => {
  it('hides reminders and local on a web browser without notification support', () => {
    const visible = ids(webNoNotify);
    expect(visible).not.toContain('reminders');
    expect(visible).not.toContain('local');
    // reminders, local and the admin-only section are all hidden here.
    expect(visible).toHaveLength(SECTIONS.length - 3);
  });

  it('shows reminders but not local on a web browser that supports notifications', () => {
    const visible = ids(web);
    expect(visible).toContain('reminders');
    expect(visible).not.toContain('local');
  });

  it('shows local and reminders on desktop', () => {
    const visible = ids(desktop);
    expect(visible).toContain('local');
    expect(visible).toContain('reminders');
  });

  it('shows all shared sections on Android', () => {
    expect(ids(android)).toEqual(SECTIONS.filter((section) => section.id !== 'local' && section.id !== 'admin').map((section) => section.id));
  });

  it('shows calendar sync and other shared sections on every platform', () => {
    for (const env of [web, webNoNotify, desktop, android]) {
      expect(ids(env)).toEqual(expect.arrayContaining(['profile', 'sessions', 'tokens', 'appearance', 'navigation', 'calendarSync', 'dataManagement', 'about']));
    }
  });

  it('hides CSV import in the offline demo', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    try {
      expect(ids(web)).not.toContain('dataManagement');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('shows the admin section only when the user is an administrator', () => {
    for (const env of [web, webNoNotify, desktop, android]) {
      expect(ids(env)).not.toContain('admin');
      expect(ids({ ...env, isAdmin: false })).not.toContain('admin');
      expect(ids({ ...env, isAdmin: true })).toContain('admin');
    }
  });

  it('groups visible sections in the designed order and drops empty groups', () => {
    expect(groupSections(getVisibleSections(android)).map((entry) => entry.group)).toEqual(['account', 'preferences', 'device', 'about']);
    expect(groupSections(getVisibleSections(webNoNotify)).map((entry) => entry.group)).toEqual(['account', 'preferences', 'about']);
  });
});

describe('handleBack (T8)', () => {
  const cases: { name: string; from: SettingsNavState; isWide: boolean; to: SettingsNavState; consumed: boolean }[] = [
    { name: 'narrow second level returns to the list', from: state({ selected: 'tokens' }), isWide: false, to: state({ selected: null }), consumed: true },
    { name: 'narrow first level is not consumed', from: state({ selected: null }), isWide: false, to: state({ selected: null }), consumed: false },
    { name: 'wide with a selection is not consumed', from: state({ selected: 'tokens', isWide: true }), isWide: true, to: state({ selected: 'tokens', isWide: true }), consumed: false },
    { name: 'wide without a selection is not consumed', from: state({ selected: null, isWide: true }), isWide: true, to: state({ selected: null, isWide: true }), consumed: false },
  ];

  it.each(cases)('$name', ({ from, isWide, to, consumed }) => {
    const result = handleBack(from, isWide);
    expect(result.consumed).toBe(consumed);
    expect(result.state).toEqual(to);
  });
});

describe('settingsNavReducer (T8)', () => {
  it('OPEN selects a section', () => {
    expect(settingsNavReducer(createNavState(false), { type: 'OPEN', id: 'sessions' }).selected).toBe('sessions');
  });

  it('OPEN of the already selected section returns the same state', () => {
    const current = state({ selected: 'about' });
    expect(settingsNavReducer(current, { type: 'OPEN', id: 'about' })).toBe(current);
  });

  it('BACK on narrow second level returns to the first level', () => {
    expect(settingsNavReducer(state({ selected: 'about' }), { type: 'BACK' }).selected).toBeNull();
  });

  it('BACK on wide keeps the selection', () => {
    expect(settingsNavReducer(state({ selected: 'about', isWide: true }), { type: 'BACK' }).selected).toBe('about');
  });

  it('VIEWPORT keeps the selection across breakpoints', () => {
    const narrow = state({ selected: 'tokens' });
    const wide = settingsNavReducer(narrow, { type: 'VIEWPORT', isWide: true });
    expect(wide).toMatchObject({ selected: 'tokens', isWide: true });
    expect(settingsNavReducer(wide, { type: 'VIEWPORT', isWide: false })).toMatchObject({ selected: 'tokens', isWide: false });
  });

  it('VIEWPORT with the same value returns the same state', () => {
    const current = state({ isWide: true });
    expect(settingsNavReducer(current, { type: 'VIEWPORT', isWide: true })).toBe(current);
  });
});

describe('resolveSelected', () => {
  const visible = getVisibleSections(webNoNotify);

  it('wide always falls back to the first visible section', () => {
    expect(resolveSelected(null, visible, true)).toBe('profile');
  });

  it('narrow keeps null as the first-level list', () => {
    expect(resolveSelected(null, visible, false)).toBeNull();
  });

  it('a section that is no longer visible falls back', () => {
    expect(resolveSelected('local', visible, true)).toBe('profile');
    expect(resolveSelected('local', visible, false)).toBeNull();
  });

  it('keeps a visible selection on both layouts', () => {
    expect(resolveSelected('tokens', visible, true)).toBe('tokens');
    expect(resolveSelected('tokens', visible, false)).toBe('tokens');
  });
});
