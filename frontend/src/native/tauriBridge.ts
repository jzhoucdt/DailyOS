import type { ReminderTiming } from './reminderTiming';
import type { ResolvedLocale } from '../i18n/types';

interface TauriEvent<T> {
  event: string;
  id: number;
  payload: T;
}

interface TauriGlobal {
  core?: { invoke?: <T>(command: string, args?: Record<string, unknown>) => Promise<T> };
  event?: { listen?: <T>(event: string, handler: (event: TauriEvent<T>) => void) => Promise<() => void> };
}

interface TauriWindow extends Window {
  __TAURI__?: TauriGlobal;
  __TAURI_INTERNALS__?: { invoke?: <T>(command: string, args?: Record<string, unknown>) => Promise<T> };
  isTauri?: boolean;
}

/** Detect the public Tauri v2 bridge without touching it in browser or Capacitor builds. */
export function isTauri(): boolean {
  if (typeof window === 'undefined') return false;
  const runtime = window as TauriWindow;
  return typeof runtime.__TAURI__?.core?.invoke === 'function'
    || typeof runtime.__TAURI_INTERNALS__?.invoke === 'function'
    || runtime.isTauri === true;
}

function tauriGlobal(): TauriGlobal | undefined {
  if (!isTauri() || typeof window === 'undefined') return undefined;
  return (window as TauriWindow).__TAURI__;
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T | undefined> {
  const bridge = tauriGlobal();
  const internalInvoke = typeof window === 'undefined' ? undefined : (window as TauriWindow).__TAURI_INTERNALS__?.invoke;
  const call = bridge?.core?.invoke ?? internalInvoke;
  return typeof call === 'function' ? call<T>(command, args) : undefined;
}

export const toggleDesktopWidget = (): Promise<boolean | undefined> => invoke<boolean>('toggle_desktop_widget');
export const getDesktopWidget = (): Promise<{ visible: boolean; opacity: number } | undefined> => invoke('get_desktop_widget');
export async function getLaunchAtLogin(): Promise<boolean | undefined> {
  const enabled: unknown = await invoke<unknown>('get_launch_at_login');
  if (enabled === undefined) return undefined;
  if (typeof enabled !== 'boolean') {
    throw new TypeError('The launch-at-login command returned an invalid value');
  }
  return enabled;
}

export const setLaunchAtLogin = (enabled: boolean): Promise<void | undefined> =>
  invoke<void>('set_launch_at_login', { enabled });
export const setWidgetOpacity = (opacity: number): Promise<void | undefined> =>
  invoke<void>('set_widget_opacity', { opacity: Math.min(1, Math.max(0, opacity)) });
export const setWidgetPinned = (pinned: boolean): Promise<void | undefined> =>
  invoke<void>('set_widget_pinned', { pinned });
export const getWidgetPinned = (): Promise<boolean | undefined> => invoke<boolean>('get_widget_pinned');
export const showMainWindow = (): Promise<void | undefined> => invoke<void>('show_main_window');
export const setDesktopLocale = (locale: ResolvedLocale): Promise<void | undefined> =>
  invoke<void>('set_desktop_locale', { locale });
export const checkForUpdates = (silent = false): Promise<string | null | undefined> => invoke('check_for_updates', { silent });
export const downloadAndRunInstaller = (url: string, filename: string): Promise<string | undefined> =>
  invoke<string>('download_and_run_installer', { url, filename });
export const notifyDesktopWidget = (focusStatus: string): Promise<void | undefined> =>
  invoke('notify_desktop_widget', { focusStatus });
export const onDesktopWidgetUpdate = (listener: (focusStatus: string) => void): Promise<() => void> =>
  tauriGlobal()?.event?.listen?.<string>('dailyos://widget-update', ({ payload }) => listener(payload))
  ?? Promise.resolve(() => undefined);
export const onDesktopWidgetOpacity = (listener: (opacity: number) => void): Promise<() => void> =>
  tauriGlobal()?.event?.listen?.<number>('dailyos://widget-opacity', ({ payload }) => listener(payload))
  ?? Promise.resolve(() => undefined);
export const showDesktopTaskReminder = (taskId: string, title: string, body: string): Promise<void | undefined> =>
  invoke('show_task_reminder', { taskId, title, body });
type ReminderAction = { taskId: string; action: 'complete' | 'snooze' };
export const onDesktopTaskReminderAction = (listener: (action: ReminderAction) => void): Promise<() => void> =>
  tauriGlobal()?.event?.listen?.<ReminderAction>('dailyos://task-reminder-action', ({ payload }) => listener(payload))
  ?? Promise.resolve(() => undefined);
export const onDesktopTaskReminderOpen = (listener: (taskId: string) => void): Promise<() => void> =>
  tauriGlobal()?.event?.listen?.<{ taskId: string }>('dailyos://task-reminder-open', ({ payload }) => listener(payload.taskId))
  ?? Promise.resolve(() => undefined);

/** Payload shared between the main window and the self-drawn desktop reminder card window. */
export interface ReminderCardPayload {
  id: string;
  taskId: string;
  title: string;
  body: string;
  dueAt: string | null;
  timing?: ReminderTiming | null;
}

export interface MainWindowState { minimized: boolean; focused: boolean; visible: boolean }

export interface ReminderCardGeometry {
  x: number; y: number; width: number; height: number;
  scaleFactor: number; cardWidth: number; margin: number;
}

export interface ShowReminderCardResult { fallback: boolean; reason?: string }

export type ReminderCardAction = 'complete' | 'snooze' | 'open';

export const getMainWindowState = (): Promise<MainWindowState | undefined> =>
  invoke<MainWindowState>('get_main_window_state');

export const showDesktopReminderCard = (payload: ReminderCardPayload, fallbackBody?: string): Promise<ShowReminderCardResult | undefined> =>
  invoke<ShowReminderCardResult>('show_desktop_reminder_card', { payload, fallbackBody });

export const dismissDesktopReminderCard = (id: string): Promise<void | undefined> =>
  invoke<void>('dismiss_desktop_reminder_card', { id });

export const getReminderCardGeometry = (): Promise<ReminderCardGeometry | undefined> =>
  invoke<ReminderCardGeometry>('get_reminder_card_geometry');

/** Resize the self-drawn reminder window to the measured CSS-px content height and re-anchor bottom-right. */
export const setReminderWindowHeight = (heightCss: number, cardCount: number): Promise<ReminderCardGeometry | null | undefined> =>
  invoke<ReminderCardGeometry | null>('set_reminder_window_height', { height: heightCss, cardCount });

export const listDesktopReminderCards = (): Promise<ReminderCardPayload[] | undefined> =>
  invoke<ReminderCardPayload[]>('list_desktop_reminder_cards');

export const reminderCardAction = (cardId: string, taskId: string, action: ReminderCardAction): Promise<void | undefined> =>
  invoke<void>('reminder_card_action', { cardId, taskId, action });

export const onReminderCardUpsert = (listener: (card: ReminderCardPayload) => void): Promise<() => void> =>
  tauriGlobal()?.event?.listen?.<ReminderCardPayload>('dailyos://reminder-card', ({ payload }) => listener(payload))
  ?? Promise.resolve(() => undefined);

export const onReminderCardDismiss = (listener: (dismiss: { id: string }) => void): Promise<() => void> =>
  tauriGlobal()?.event?.listen?.<{ id: string }>('dailyos://reminder-card-dismiss', ({ payload }) => listener(payload))
  ?? Promise.resolve(() => undefined);

/** Uses the OS-backed Windows toast plugin. Web and Android runtimes remain untouched. */
export async function sendNativeToast(title: string, body: string): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    await invoke<void>('show_native_notification', { title, body });
    return true;
  } catch {
    return false;
  }
}

export const sleepArchiveEvent = 'dailyos:sleep-archive';

export async function installTauriMainListeners(): Promise<() => void> {
  const listen = tauriGlobal()?.event?.listen;
  if (!listen) return () => undefined;

  return listen('dailyos://toggle-sleep', () => window.dispatchEvent(new Event(sleepArchiveEvent)));
}
