import type { ReminderTiming } from './reminderTiming';
import type { ResolvedLocale } from '../i18n/types';

interface TauriEvent<T> {
  event: string;
  id: number;
  payload: T;
}

interface TauriWindow extends Window {
  __TAURI_INTERNALS__?: { invoke?: <T>(command: string, args?: Record<string, unknown>) => Promise<T> };
}

function tauriInternals() {
  return typeof window === 'undefined' ? undefined : (window as TauriWindow).__TAURI_INTERNALS__;
}

export function isTauri(): boolean {
  return typeof tauriInternals()?.invoke === 'function';
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T | undefined> {
  const runtime = tauriInternals();
  return typeof runtime?.invoke === 'function' ? runtime.invoke<T>(command, args) : undefined;
}

type TauriListen = <T>(event: string, handler: (event: TauriEvent<T>) => void) => Promise<() => void>;
let desktopListen: TauriListen | undefined;

/** Each desktop entry point supplies Tauri's module API before mounting. */
export function setTauriEventListener(listen: TauriListen | undefined): void {
  desktopListen = listen;
}

function listen<T>(event: string, handler: (event: TauriEvent<T>) => void): Promise<() => void> {
  return desktopListen?.(event, handler) ?? Promise.resolve(() => undefined);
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
export async function openTrustedReleaseUrl(url: string): Promise<void> {
  const runtime = tauriInternals();
  if (typeof runtime?.invoke !== 'function') throw new Error('Tauri IPC is unavailable');
  await runtime.invoke<void>('open_trusted_release_url', { url });
}
export const notifyDesktopWidget = (focusStatus: string): Promise<void | undefined> =>
  invoke('notify_desktop_widget', { focusStatus });
export const onDesktopWidgetUpdate = (listener: (focusStatus: string) => void): Promise<() => void> =>
  listen<string>('dailyos://widget-update', ({ payload }) => listener(payload));
export const onDesktopWidgetOpacity = (listener: (opacity: number) => void): Promise<() => void> =>
  listen<number>('dailyos://widget-opacity', ({ payload }) => listener(payload));
export const showDesktopTaskReminder = (taskId: string, title: string, body: string): Promise<void | undefined> =>
  invoke('show_task_reminder', { taskId, title, body });
type ReminderAction = { taskId: string; action: 'complete' | 'snooze' };
export const onDesktopTaskReminderAction = (listener: (action: ReminderAction) => void): Promise<() => void> =>
  listen<ReminderAction>('dailyos://task-reminder-action', ({ payload }) => listener(payload));
export const onDesktopTaskReminderOpen = (listener: (taskId: string) => void): Promise<() => void> =>
  listen<{ taskId: string }>('dailyos://task-reminder-open', ({ payload }) => listener(payload.taskId));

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
  listen<ReminderCardPayload>('dailyos://reminder-card', ({ payload }) => listener(payload));

export const onReminderCardDismiss = (listener: (dismiss: { id: string }) => void): Promise<() => void> =>
  listen<{ id: string }>('dailyos://reminder-card-dismiss', ({ payload }) => listener(payload));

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

export function installTauriMainListeners(): Promise<() => void> {
  return listen('dailyos://toggle-sleep', () => window.dispatchEvent(new Event(sleepArchiveEvent)));
}
