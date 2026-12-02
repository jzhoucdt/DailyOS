/** Reminder flags ride inside reminderOffsets as out-of-range markers: storage/sync stay unchanged and older clients ignore them (a marker resolves to a far-past time). */
export const PERSISTENT_REMINDER = 9_999_001;
export const END_REMINDER = 9_999_002;

/** Offsets pre-checked for a brand-new task that already has a time anchor (due/start). Sorted ascending: 0 = on time, 5 = five minutes early. */
export const DEFAULT_NEW_TASK_REMINDER_OFFSETS: readonly number[] = [0, 5];
const markers: ReadonlySet<number> = new Set([PERSISTENT_REMINDER, END_REMINDER]);

export interface ReminderParts { offsets: number[]; atEnd: boolean; persistent: boolean }

export function splitReminderOffsets(raw: readonly number[] | null | undefined): ReminderParts {
  const list = raw ?? [];
  return {
    offsets: [...new Set(list.filter((value) => Number.isFinite(value) && value >= 0 && !markers.has(value)))].sort((a, b) => a - b),
    atEnd: list.includes(END_REMINDER),
    persistent: list.includes(PERSISTENT_REMINDER),
  };
}

export function joinReminderOffsets({ offsets, atEnd, persistent }: ReminderParts): number[] {
  const base = [...new Set(offsets)].sort((a, b) => a - b);
  const hasAny = base.length > 0 || atEnd;
  return [...base, ...(atEnd ? [END_REMINDER] : []), ...(persistent && hasAny ? [PERSISTENT_REMINDER] : [])];
}
