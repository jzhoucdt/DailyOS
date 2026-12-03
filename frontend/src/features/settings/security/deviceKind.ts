export type DeviceKind = 'phone' | 'desktop' | 'browser' | 'generic';
export type SessionDeviceType = 'pc' | 'web' | 'android' | 'cli';

export function getSessionDeviceType(deviceName: string, platform: string): SessionDeviceType | undefined {
  const name = deviceName.trim();
  if (/^DailyOS Desktop\b/i.test(name)) return 'pc';
  if (/^DailyOS Web\b/i.test(name)) return 'web';
  if (/^DailyOS Android\b/i.test(name)) return 'android';
  if (/\bCLI\b/i.test(name) || platform.toLowerCase() === 'cli') return 'cli';
  if (platform.toLowerCase() === 'web') return 'web';
  if (platform.toLowerCase() === 'android') return 'android';
  return undefined;
}

const phone = ['android', 'ios', 'iphone', 'ipad', 'mobile', 'harmony'];
const desktop = ['windows', 'win32', 'macos', 'darwin', 'mac', 'linux', 'desktop', 'tauri'];
const browser = ['web', 'browser', 'chrome', 'safari', 'firefox', 'edge'];

/** Pure mapping from the platform string to an icon class; unknown platforms are generic. */
export function getDeviceKind(platform: string | null | undefined): DeviceKind {
  const value = (platform ?? '').trim().toLowerCase();
  if (!value) return 'generic';
  if (phone.some((key) => value.includes(key))) return 'phone';
  if (desktop.some((key) => value.includes(key))) return 'desktop';
  if (browser.some((key) => value.includes(key))) return 'browser';
  return 'generic';
}
