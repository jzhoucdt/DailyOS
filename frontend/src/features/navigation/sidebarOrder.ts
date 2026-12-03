import { demoLocalKey } from '../../demo/demoMode';

/** Helpers for drag-and-drop ordering of sidebar rows (projects and tags). */

/** Sorts `items` by the position of their id in `order`; unknown ids keep their relative order at the end. */
export function applyOrder<T extends { id: string }>(items: T[], order: readonly string[] | undefined): T[] {
  if (!order?.length) return items;
  const rank = new Map(order.map((id, index) => [id, index]));
  return items.map((item, index) => ({ item, index }))
    .sort((a, b) => (rank.get(a.item.id) ?? order.length + a.index) - (rank.get(b.item.id) ?? order.length + b.index))
    .map(({ item }) => item);
}

/** Moves `dragId` to the slot currently occupied by `targetId`. */
export function moveId(ids: readonly string[], dragId: string, targetId: string): string[] {
  const from = ids.indexOf(dragId);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return [...ids];
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, dragId);
  return next;
}

const tagOrderKey = (userId: string) => demoLocalKey(`dailyos-tag-order:${userId}`);

export function readLocalTagOrder(userId: string): string[] | undefined {
  try {
    const raw = globalThis.localStorage?.getItem(tagOrderKey(userId));
    const list: unknown = raw ? JSON.parse(raw) : undefined;
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : undefined;
  } catch { return undefined; }
}

export function writeLocalTagOrder(userId: string, order: string[]): void {
  try { globalThis.localStorage?.setItem(tagOrderKey(userId), JSON.stringify(order)); } catch { /* synced prefs still carry the order */ }
}
