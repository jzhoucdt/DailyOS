type NativePlugin = {
  getKeepAliveStatus?: (options?: Record<string, never>) => Promise<AndroidKeepAliveStatus>;
  requestNotificationPermission?: (options?: Record<string, never>) => Promise<{ granted: boolean }>;
  requestIgnoreBatteryOptimizations?: (options?: Record<string, never>) => Promise<{ opened: boolean }>;
  requestExactAlarmPermission?: (options?: Record<string, never>) => Promise<{ granted: boolean }>;
  openAutoStartSettings?: (options?: Record<string, never>) => Promise<{ opened: boolean }>;
  scheduleTaskNotification?: (options: AndroidReminder) => Promise<void>;
  cancelTaskNotification?: (options: { id: string }) => Promise<void>;
  syncWidgetData?: (options: { tasks: Array<{ id: string; title: string; completed?: boolean; version?: number }>; focusStatus?: string }) => Promise<void>;
  enqueueNativeOutboxFlush?: (options: {
    baseUrl: string; accessToken: string; refreshToken: string; sessionId: string;
    mutations: Array<Record<string, unknown>>;
  }) => Promise<void>;
  getNativeSession?: (options: { sessionId: string }) => Promise<{ accessToken?: string; refreshToken?: string; previousRefreshToken?: string }>;
  clearNativeSession?: (options?: Record<string, never>) => Promise<void>;
  checkAndroidApkUpdate?: (options?: { baseUrl?: string }) => Promise<{ available: boolean; version?: string }>;
};

export interface AndroidReminder {
  id: string;
  title: string;
  body?: string;
  note?: string;
  at: number;
  displayAt: number;
  isAllDay: boolean;
  displayTimezone?: string;
  taskId?: string;
  version?: number;
  persistent?: boolean;
}

export interface AndroidKeepAliveStatus {
  notifications: boolean;
  exactAlarm: boolean;
  batteryOptimizationIgnored: boolean;
  manufacturer: string;
}

type BackListener = { remove: () => void | Promise<void> };
type AppPlugin = {
  addListener?: (event: 'backButton', callback: () => void) => BackListener | Promise<BackListener>;
};

type CapacitorRuntime = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: Record<string, NativePlugin | undefined> & { App?: AppPlugin };
  registerPlugin?: <T>(name: string) => T;
};

function capacitor(): CapacitorRuntime | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { Capacitor?: CapacitorRuntime }).Capacitor;
}

export function isAndroidCapacitor(): boolean {
  try {
    const runtime = capacitor();
    return runtime?.getPlatform?.() === 'android' ||
      (runtime?.isNativePlatform?.() === true && runtime.getPlatform?.() === 'android');
  } catch {
    return false;
  }
}

export function subscribeAndroidBack(onBack: () => void) {
  const app = isAndroidCapacitor() ? capacitor()?.Plugins?.App : undefined;
  const addListener = app?.addListener;
  if (typeof addListener !== 'function') return;
  let active = true;
  const listener = (async () => addListener.call(app, 'backButton', () => {
    if (active) onBack();
  }))().catch(() => undefined);
  return () => {
    active = false;
    void listener.then((handle) => handle?.remove()).catch(() => undefined);
  };
}

export async function getAndroidKeepAliveStatus() {
  const status = await invoke('DailyNotification', 'getKeepAliveStatus', {});
  if (!status) return undefined;

  // The Settings view uses these names for its permission indicators.
  return {
    ...status,
    notificationGranted: status.notifications,
    exactAlarmGranted: status.exactAlarm,
    batteryIgnored: status.batteryOptimizationIgnored,
  };
}

export async function requestAndroidNotificationPermission(): Promise<boolean | undefined> {
  const result = await invoke('DailyNotification', 'requestNotificationPermission', {});
  return result?.granted;
}

export async function requestAndroidBatteryOptimization(): Promise<boolean | undefined> {
  const result = await invoke('DailyNotification', 'requestIgnoreBatteryOptimizations', {});
  return result?.opened;
}

export async function requestAndroidExactAlarmPermission(): Promise<boolean | undefined> {
  const result = await invoke('DailyNotification', 'requestExactAlarmPermission', {});
  return result?.granted;
}

export async function openAndroidAutoStartSettings(): Promise<boolean | undefined> {
  const result = await invoke('DailyNotification', 'openAutoStartSettings', {});
  return result?.opened;
}

function plugin(name = 'DailyNotification'): NativePlugin | undefined {
  if (!isAndroidCapacitor()) return undefined;
  const runtime = capacitor();
  try {
    return runtime?.Plugins?.[name] ?? runtime?.registerPlugin?.<NativePlugin>(name);
  } catch {
    return undefined;
  }
}

async function invoke<K extends keyof NativePlugin>(name: string, method: K, options: Parameters<NonNullable<NativePlugin[K]>>[0]): Promise<Awaited<ReturnType<NonNullable<NativePlugin[K]>>> | undefined> {
  const target = plugin(name)?.[method] as ((value: typeof options) => Promise<unknown>) | undefined;
  return target ? await target(options) as Awaited<ReturnType<NonNullable<NativePlugin[K]>>> : undefined;
}

export async function scheduleTaskNotification(options: AndroidReminder): Promise<void> {
  await invoke('DailyNotification', 'scheduleTaskNotification', options);
}

export async function cancelTaskNotification(id: string): Promise<void> {
  await invoke('DailyNotification', 'cancelTaskNotification', { id });
}

export async function syncWidgetData(options: { tasks: Array<{ id: string; title: string; completed?: boolean; version?: number }>; focusStatus?: string }): Promise<void> {
  await invoke('DailyNotification', 'syncWidgetData', options);
}

export async function enqueueNativeOutboxFlush(options: {
  baseUrl: string; accessToken: string; refreshToken: string; sessionId: string; mutations: Array<Record<string, unknown>>;
}): Promise<void> {
  await invoke('DailyNotification', 'enqueueNativeOutboxFlush', options);
}

export const getNativeSession = (sessionId: string) => invoke('DailyNotification', 'getNativeSession', { sessionId });
export const clearNativeSession = () => invoke('DailyNotification', 'clearNativeSession', {});

export async function checkAndroidApkUpdate(options?: { baseUrl?: string }): Promise<{ available: boolean; version?: string } | undefined> {
  return invoke('ApkUpdater', 'checkAndroidApkUpdate', options ?? {});
}
