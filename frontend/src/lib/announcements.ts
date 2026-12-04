export type AnnouncementLevel = 'info' | 'warning' | 'maintenance';

export interface Announcement {
  id: string;
  title: string;
  message: string;
  level: AnnouncementLevel;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
  dismissible: boolean;
  created_by: string | null;
  created_at: string;
}

const dismissedKey = 'dailyos.announcements.dismissed';

/** Dismissed ids live in sessionStorage only, so a new browser session shows the notice again. */
export function readDismissedAnnouncements(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(globalThis.sessionStorage?.getItem(dismissedKey) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch { return new Set(); }
}

export function dismissAnnouncement(id: string): Set<string> {
  const next = readDismissedAnnouncements().add(id);
  try { globalThis.sessionStorage?.setItem(dismissedKey, JSON.stringify([...next])); } catch { /* The dismissal still applies in memory. */ }
  return next;
}

export function isAnnouncementList(value: unknown): value is Announcement[] {
  return Array.isArray(value) && value.every((item) => item && typeof item === 'object' && typeof (item as Announcement).id === 'string');
}
