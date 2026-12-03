import { isAndroidCapacitor } from '../native/androidBridge';
import { isTauri } from '../native/tauriBridge';

const clientIdKey = 'dailyos.client_id';
const uuidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
let temporaryClientId: string | undefined;

function createClientId(): string | undefined {
  const crypto = globalThis.crypto;
  if (crypto?.randomUUID) return crypto.randomUUID();
  if (!crypto?.getRandomValues) return undefined;

  // getRandomValues is also available on HTTP origins where randomUUID is unavailable.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const uuid = new DataView(bytes.buffer);
  uuid.setUint8(6, (uuid.getUint8(6) & 0x0f) | 0x40);
  uuid.setUint8(8, (uuid.getUint8(8) & 0x3f) | 0x80);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function getClientId(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const stored = window.localStorage.getItem(clientIdKey);
    if (stored && uuidPattern.test(stored)) return stored;
  } catch { /* Storage can be disabled. */ }

  const id = temporaryClientId ?? createClientId();
  if (id) {
    try {
      window.localStorage.setItem(clientIdKey, id);
      temporaryClientId = undefined;
    } catch { temporaryClientId = id; }
  }
  return id;
}

export function getAuthDevice() {
  const navigator = globalThis.navigator;
  const agent = navigator?.userAgent ?? '';

  if (isAndroidCapacitor()) return { device_name: 'DailyOS Android', platform: 'android' };
  if (isTauri()) {
    const os = `${navigator?.platform ?? ''} ${agent}`;
    if (/Win32|Windows/i.test(os)) return { device_name: 'DailyOS Desktop (Windows)', platform: 'windows' };
    if (/MacIntel|Macintosh|Mac OS/i.test(os)) return { device_name: 'DailyOS Desktop (macOS)', platform: 'macos' };
    if (/Linux/i.test(os)) return { device_name: 'DailyOS Desktop (Linux)', platform: 'linux' };
    return { device_name: 'DailyOS Desktop', platform: 'desktop' };
  }

  const browsers = [
    ['Edge', /\b(?:Edg(?:A|iOS)?|Edge)\//i],
    ['Firefox', /\b(?:Firefox|FxiOS)\//i],
    ['Chrome', /\b(?:Chrome|CriOS)\//i],
    ['Safari', /\bSafari\//i],
  ] as const;
  const browser = !/\b(?:OPR|Opera|SamsungBrowser)\//i.test(agent) && browsers.find(([, match]) => match.test(agent));
  return { device_name: browser ? `DailyOS Web (${browser[0]})` : 'DailyOS Web', platform: 'web' };
}
