import { formatDate, t } from '../../i18n';
import { describeError } from '../../runtime';

export type SettingsResult = (message: string) => void;

export function messageFor(error: unknown): string {
  return describeError(error);
}

export function dateLabel(value: string | null | undefined): string {
  if (!value) return t('settings.noRecord');
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? t('settings.noRecord') : formatDate(date, { dateStyle: 'medium', timeStyle: 'short' });
}
