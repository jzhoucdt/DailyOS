const LIVE_NOTE_KEY_PREFIX = 'dailyos:focus-live-note:';

export function readLiveNoteDraft(sessionId: string): string | null {
  try {
    return localStorage.getItem(LIVE_NOTE_KEY_PREFIX + sessionId);
  } catch {
    return null;
  }
}

export function writeLiveNoteDraft(sessionId: string, note: string): void {
  try {
    localStorage.setItem(LIVE_NOTE_KEY_PREFIX + sessionId, note);
  } catch {
    // Gracefully no-op if localStorage unavailable
  }
}

export function clearLiveNoteDraft(sessionId: string): void {
  try {
    localStorage.removeItem(LIVE_NOTE_KEY_PREFIX + sessionId);
  } catch {
    // Gracefully no-op
  }
}
