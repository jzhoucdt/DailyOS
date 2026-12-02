/**
 * Last self-drawn reminder window failure, surfaced in the settings reminder section.
 * Desktop delivery no longer silently falls back to the OS toast; instead the native error reason is recorded here.
 */

export interface ReminderDiagnostic {
  at: number;
  reason: string;
}

let current: ReminderDiagnostic | null = null;
const listeners = new Set<() => void>();

export function getReminderDiagnostic(): ReminderDiagnostic | null {
  return current;
}

export function subscribeReminderDiagnostic(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setReminderDiagnostic(reason: string | null): void {
  current = reason ? { at: Date.now(), reason } : null;
  listeners.forEach((listener) => listener());
}
