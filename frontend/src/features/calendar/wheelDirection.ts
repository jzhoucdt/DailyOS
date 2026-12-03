import { t } from '../../i18n';
import { demoLocalKey } from '../../demo/demoMode';
import { useSyncExternalStore } from 'react';
import type { WheelDirection } from './wheelPaging';

/** Per-device preference: a side-wheel mouse is hardware-specific, so this stays in localStorage and is not synced. */
const key = demoLocalKey('dailyos:calendar-wheel-direction'), eventName = 'dailyos:calendar-wheel-direction-pref';
let fallback: WheelDirection = 'default';

export const wheelDirectionOptions: readonly { value: WheelDirection; label: string }[] = [
  { value: 'default', get label() { return t('calendar.wheelDefault'); } },
  { value: 'reversed', get label() { return t('calendar.wheelReverse'); } },
];

const normalize = (value: unknown): WheelDirection => (value === 'reversed' ? 'reversed' : 'default');

export function getCalendarWheelDirection(): WheelDirection {
  try { const v = localStorage.getItem(key); return v === null ? fallback : normalize(v); } catch { return fallback; }
}

function subscribe(fn: () => void) {
  window.addEventListener(eventName, fn);
  window.addEventListener('storage', fn);
  return () => { window.removeEventListener(eventName, fn); window.removeEventListener('storage', fn); };
}

export function useCalendarWheelDirection(): WheelDirection {
  return useSyncExternalStore(subscribe, getCalendarWheelDirection, () => 'default');
}

export function setCalendarWheelDirection(value: WheelDirection): void {
  fallback = normalize(value);
  if (typeof window === 'undefined') return;
  try { localStorage.setItem(key, fallback); } catch { /* Keep the in-memory setting. */ }
  window.dispatchEvent(new Event(eventName));
}
