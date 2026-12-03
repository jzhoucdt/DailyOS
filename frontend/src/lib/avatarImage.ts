import { t } from '../i18n';
import { demoLocalKey } from '../demo/demoMode';
const SIZE = 256;
const MAX_BYTES = 40 * 1024;
const storageKey = (userId: string) => demoLocalKey(`dailyos-avatar:${userId}`);

export function readLocalAvatar(userId: string): string | undefined {
  try { return globalThis.localStorage?.getItem(storageKey(userId)) || undefined; } catch { return undefined; }
}

export function writeLocalAvatar(userId: string, dataUrl: string | null): void {
  try {
    if (dataUrl) globalThis.localStorage?.setItem(storageKey(userId), dataUrl);
    else globalThis.localStorage?.removeItem(storageKey(userId));
  } catch { /* The synced preference still carries the avatar. */ }
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('settings.avatar.readError'))); };
    image.src = url;
  });
}

const approxBytes = (dataUrl: string) => Math.floor((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75);

/** Center-crops the picked image to a 256x256 square and encodes it as a small WebP/JPEG data URL. */
export async function fileToAvatarDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error(t('settings.avatar.fileType'));
  const image = await loadImage(file);
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  if (!side) throw new Error(t('settings.avatar.readError'));
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error(t('settings.avatar.unsupported'));
  context.fillStyle = '#FFFFFF';
  context.fillRect(0, 0, SIZE, SIZE);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, SIZE, SIZE);
  let result = '';
  for (const quality of [0.82, 0.7, 0.55]) {
    result = canvas.toDataURL('image/webp', quality);
    if (!result.startsWith('data:image/webp')) result = canvas.toDataURL('image/jpeg', quality);
    if (approxBytes(result) <= MAX_BYTES) break;
  }
  return result;
}
