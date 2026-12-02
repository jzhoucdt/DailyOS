import { describeError } from '../../runtime';

export type SettingsResult = (message: string) => void;

export function messageFor(error: unknown): string {
  return describeError(error);
}

export function dateLabel(value: string | null | undefined): string {
  if (!value) return '尚无记录';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '尚无记录' : date.toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
}
