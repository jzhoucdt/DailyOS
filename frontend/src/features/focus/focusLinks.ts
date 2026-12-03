import { demoLocalKey } from '../../demo/demoMode';

/**
 * The backend `focus_sessions` table only has `task_id`, so a habit link is kept locally
 * (session id -> habit id). Task links still sync through `taskId`.
 */
const KEY = demoLocalKey('dailyos:focus-habit-links');

function read(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function loadHabitLinks(): Record<string, string> {
  return read();
}

export function saveHabitLink(sessionId: string, habitId: string | null): Record<string, string> {
  const links = read();
  if (habitId) links[sessionId] = habitId; else delete links[sessionId];
  try {
    window.localStorage.setItem(KEY, JSON.stringify(links));
  } catch {
    /* storage unavailable: link stays in memory for this session only */
  }
  return links;
}
