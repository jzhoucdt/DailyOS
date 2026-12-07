/**
 * Clean focus notification utility with graceful permission handling.
 */

let permissionRequested = false;

/**
 * Request notification permission gently (only on explicit user action).
 * Returns true if granted, false otherwise.
 */
export async function requestNotificationPermission(): Promise<boolean> {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;

  if (permissionRequested) return false;
  permissionRequested = true;

  try {
    const result = await Notification.requestPermission();
    return result === 'granted';
  } catch {
    return false;
  }
}

/**
 * Show a focus completion notification (only if permission is already granted).
 */
export function showFocusCompleteNotification(title: string, duration: string) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

  try {
    const notification = new Notification('专注完成 · Focus Complete', {
      body: `${title}\n${duration}`,
      tag: 'dailyos-focus-complete',
      requireInteraction: false,
      silent: false,
    });

    // Auto-close after 5 seconds
    setTimeout(() => notification.close(), 5000);
  } catch {
    // Gracefully no-op
  }
}

/**
 * Show a break-end reminder notification.
 */
export function showBreakEndNotification() {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

  try {
    const notification = new Notification('休息结束 · Break Complete', {
      body: '休息时间到，准备开始新一轮专注吧',
      tag: 'dailyos-break-end',
      requireInteraction: false,
      silent: false,
    });

    setTimeout(() => notification.close(), 5000);
  } catch {
    // Gracefully no-op
  }
}
