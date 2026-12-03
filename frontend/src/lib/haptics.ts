import { useSyncExternalStore } from 'react';
import { demoLocalKey } from '../demo/demoMode';
export type HapticKind = 'lift' | 'tick' | 'drop' | 'success' | 'cancel';
type Plugin = {
  fireHaptic?: (options: { kind: HapticKind }) => Promise<unknown>;
  impact?: (options: { style: 'MEDIUM' | 'LIGHT' }) => Promise<void>;
  selectionChanged?: () => Promise<void>;
  notification?: (options: { type: 'SUCCESS' | 'WARNING' }) => Promise<void>;
};
type CapacitorRuntime = {
  getPlatform?: () => string;
  Plugins?: Record<string, Plugin | undefined>;
  registerPlugin?: <T>(name: string) => T;
  isPluginAvailable?: (name: string) => boolean;
};
type RuntimeWindow = Window & { Capacitor?: CapacitorRuntime; __TAURI__?: unknown; __TAURI_INTERNALS__?: unknown; isTauri?: boolean };
const key = demoLocalKey('dailyos:haptics-enabled'), eventName = 'dailyos:haptics-pref';
const patterns: Record<HapticKind, number | number[]> = { lift: 12, tick: 4, drop: 8, success: [10,40,14], cancel: [6,30,6] };
let enabledFallback = true, last = -Infinity, pending: HapticKind | undefined, timer: ReturnType<typeof setTimeout> | undefined;
function enabled() { try { const v = localStorage.getItem(key); return v === null ? enabledFallback : v !== 'false'; } catch { return enabledFallback; } }
function subscribe(fn: () => void) { window.addEventListener(eventName, fn); window.addEventListener('storage', fn); return () => { window.removeEventListener(eventName, fn); window.removeEventListener('storage', fn); }; }
export function useHapticsEnabled() { return useSyncExternalStore(subscribe, enabled, () => true); }
export function setHapticsEnabled(value: boolean) { enabledFallback = value; if (!value) { clearTimeout(timer); timer = undefined; pending = undefined; last = -Infinity; } if (typeof window === 'undefined') return; try { localStorage.setItem(key, String(value)); } catch { /* Keep the in-memory setting. */ } window.dispatchEvent(new Event(eventName)); }
function web(runtime: RuntimeWindow, kind: HapticKind) { if (enabled()) try { runtime.navigator.vibrate?.(patterns[kind]); } catch { /* Unsupported or denied by the device. */ } }
function effect(plugin: Plugin, kind: HapticKind): Promise<void> | undefined { switch (kind) { case 'lift': return plugin.impact?.({ style: 'MEDIUM' }); case 'tick': return plugin.selectionChanged?.(); case 'drop': return plugin.impact?.({ style: 'LIGHT' }); case 'success': return plugin.notification?.({ type: 'SUCCESS' }); case 'cancel': return plugin.notification?.({ type: 'WARNING' }); } }
async function emit(runtime: RuntimeWindow, kind: HapticKind) {
  if (!enabled()) return;
  last = performance.now();
  const bridge = runtime.Capacitor;
  let platform: string | undefined;
  try { platform = bridge?.getPlatform?.(); } catch { /* Browser feedback remains available. */ }

  if (bridge && platform === 'android') {
    // The local Android HapticsPlugin registers as Haptics. Older builds may expose fireHaptic elsewhere.
    for (const name of ['HapticsPlugin', 'Haptics', 'DailyNotification']) {
      if (!enabled()) return;
      try {
        const plugin = bridge.Plugins?.[name] ?? (bridge.isPluginAvailable?.(name) === true ? bridge.registerPlugin?.<Plugin>(name) : undefined);
        if (typeof plugin?.fireHaptic === 'function') {
          await plugin.fireHaptic({ kind });
          return;
        }
      } catch { /* Continue through the available bridges. */ }
    }

    if (!enabled()) return;
    try {
      // Capacitor exposes @capacitor/haptics as Haptics when the standard plugin is installed.
      const plugin = bridge.Plugins?.Haptics ?? (bridge.isPluginAvailable?.('Haptics') !== false ? bridge.registerPlugin?.<Plugin>('Haptics') : undefined);
      const request = plugin && effect(plugin, kind);
      if (request) {
        await request;
        return;
      }
    } catch { /* Browser feedback remains available. */ }
  }
  web(runtime, kind);
}
export const haptics = { fire(kind: HapticKind) {
  if (typeof window === 'undefined' || !enabled()) return;
  const runtime = window as RuntimeWindow;
  if (runtime.__TAURI__ || runtime.__TAURI_INTERNALS__ || runtime.isTauri) return;
  const wait = 30 - (performance.now() - last);
  if (wait <= 0 && timer === undefined) { void emit(runtime, kind); return; }
  if (kind !== 'tick' || !pending) pending = kind;
  timer ??= setTimeout(() => { const next = pending; pending = undefined; timer = undefined; if (next) void emit(runtime, next); }, Math.max(0, Math.ceil(wait)));
} };
