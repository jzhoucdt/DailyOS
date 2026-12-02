export function webTaskReminderPermission(): NotificationPermission | 'unsupported' {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

export async function requestWebTaskReminderPermission(): Promise<NotificationPermission | 'unsupported'> {
  return webTaskReminderPermission() === 'unsupported' ? 'unsupported' : Notification.requestPermission();
}

export async function deliverWebTaskReminder(id: string, title: string, body: string): Promise<boolean> {
  if (webTaskReminderPermission() !== 'granted') return false;
  const options: NotificationOptions = { body, tag: `dailyos-task-${id}` };
  const registration = await navigator.serviceWorker?.getRegistration();
  if (registration?.active) {
    await registration.showNotification(title, options);
  } else {
    const notification = new Notification(title, options);
    notification.onclick = () => { window.focus(); notification.close(); };
  }
  return true;
}
