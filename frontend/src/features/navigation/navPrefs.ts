import { t } from '../../i18n';
import { demoLocalKey } from '../../demo/demoMode';
import type { NavTab } from '../../types';

export type PrimaryNav = Extract<NavTab, 'tasks' | 'calendar' | 'focus' | 'habits' | 'stats' | 'filters' | 'settings'>;
export type HomePage = 'first' | Exclude<PrimaryNav, 'settings'>;

export const navIds: readonly PrimaryNav[] = ['tasks', 'calendar', 'focus', 'habits', 'stats', 'filters', 'settings'];
export const navLabels: Record<PrimaryNav, string> = {
  get tasks() { return t('views.nav.tasks'); },
  get calendar() { return t('views.nav.calendar'); },
  get focus() { return t('views.nav.focus'); },
  get habits() { return t('views.nav.habits'); },
  get stats() { return t('views.nav.stats'); },
  get filters() { return t('views.nav.filters'); },
  get settings() { return t('views.nav.settings'); },
};
export const homeOptions: { id: HomePage; label: string }[] = [
  { id: 'first', get label() { return t('views.nav.firstHome'); } },
  { id: 'tasks', get label() { return navLabels.tasks; } },
  { id: 'calendar', get label() { return navLabels.calendar; } },
  { id: 'focus', get label() { return navLabels.focus; } },
  { id: 'habits', get label() { return navLabels.habits; } },
  { id: 'stats', get label() { return navLabels.stats; } },
  { id: 'filters', get label() { return t('views.nav.filterHome'); } },
];
export const defaultNavOrder: PrimaryNav[] = [...navIds];
export const defaultNavPinned: PrimaryNav[] = ['tasks', 'calendar', 'focus', 'habits'];
export const minPinned = 2;
export const maxPinned = 5;

export interface NavPrefs { homePage: HomePage; order: PrimaryNav[]; pinned: PrimaryNav[] }
export const defaultNavPrefs: NavPrefs = { homePage: 'first', order: defaultNavOrder, pinned: defaultNavPinned };

const isNav = (value: unknown): value is PrimaryNav => typeof value === 'string' && (navIds as readonly string[]).includes(value);
const unique = (items: unknown): PrimaryNav[] => Array.isArray(items) ? [...new Set(items.filter(isNav))] : [];

export function normalizeOrder(raw: unknown): PrimaryNav[] {
  const known = unique(raw);
  return [...known, ...navIds.filter((id) => !known.includes(id))];
}

export function normalizePinned(raw: unknown, order: PrimaryNav[]): PrimaryNav[] {
  const chosen = unique(raw);
  const base = chosen.length >= minPinned ? chosen.slice(0, maxPinned) : defaultNavPinned;
  return order.filter((id) => base.includes(id));
}

export function normalizeHome(raw: unknown): HomePage {
  return raw === 'first' || (isNav(raw) && raw !== 'settings') ? raw as HomePage : 'first';
}

export function normalizeNavPrefs(raw: { homePage?: unknown; navOrder?: unknown; navPinned?: unknown }): NavPrefs {
  const order = normalizeOrder(raw.navOrder);
  return { homePage: normalizeHome(raw.homePage), order, pinned: normalizePinned(raw.navPinned, order) };
}

export function resolveHome(prefs: NavPrefs): PrimaryNav {
  return prefs.homePage === 'first' ? prefs.pinned[0] ?? 'tasks' : prefs.homePage;
}

export function moveNav(order: PrimaryNav[], id: PrimaryNav, delta: -1 | 1): PrimaryNav[] {
  const from = order.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return order;
  const next = [...order];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

export function togglePinned(pinned: PrimaryNav[], order: PrimaryNav[], id: PrimaryNav): PrimaryNav[] {
  if (pinned.includes(id)) return pinned.length <= minPinned ? pinned : pinned.filter((item) => item !== id);
  return pinned.length >= maxPinned ? pinned : order.filter((item) => item === id || pinned.includes(item));
}

export function pinnedInOrder(prefs: NavPrefs): PrimaryNav[] {
  return prefs.order.filter((id) => prefs.pinned.includes(id));
}

const storageKey = demoLocalKey('dailyos-nav-prefs');

export function readLocalNavPrefs(): NavPrefs | undefined {
  try {
    const raw = globalThis.localStorage?.getItem(storageKey);
    return raw ? normalizeNavPrefs(JSON.parse(raw) as Record<string, unknown>) : undefined;
  } catch { return undefined; }
}

export function writeLocalNavPrefs(prefs: NavPrefs): void {
  try {
    globalThis.localStorage?.setItem(storageKey, JSON.stringify({ homePage: prefs.homePage, navOrder: prefs.order, navPinned: prefs.pinned }));
  } catch { /* In-memory preferences still apply for this session. */ }
}
