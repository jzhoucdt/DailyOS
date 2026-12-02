import type { HabitCheckin } from '../../types/domain';
import { dayKey } from '../../utils/viewData';

/** Check-in rows with a positive count for one habit, keyed by YYYY-MM-DD. */
export function checkinDates(checkins: HabitCheckin[], habitId: string): Map<string, HabitCheckin> {
  const rows = new Map<string, HabitCheckin>();
  for (const row of checkins) if (row.habitId === habitId && row.count > 0) rows.set(row.checkinDate, row);
  return rows;
}

/** Month check-in count and completion rate (against days elapsed so far in that month). */
export function monthStats(dates: Map<string, HabitCheckin>, month: Date, now: Date) {
  const prefix = dayKey(month).slice(0, 7);
  const monthDone = [...dates.keys()].filter((key) => key.startsWith(prefix)).length;
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const current = month.getFullYear() === now.getFullYear() && month.getMonth() === now.getMonth();
  const elapsed = current ? now.getDate() : month > now ? 0 : length;
  return { prefix, monthDone, rate: elapsed ? Math.min(100, Math.round((monthDone / elapsed) * 100)) : 0 };
}
