import { t } from '../i18n';
import type { Priority } from '../types';

export const PRIORITY_CONFIG: Record<Priority, { label: string; shortLabel: string; color: string }> = {
  high: { get label() { return t('tasks.highPriority'); }, get shortLabel() { return t('tasks.high'); }, color: 'var(--priority-high)' },
  medium: { get label() { return t('tasks.mediumPriority'); }, get shortLabel() { return t('tasks.medium'); }, color: 'var(--priority-medium)' },
  low: { get label() { return t('tasks.lowPriority'); }, get shortLabel() { return t('tasks.low'); }, color: 'var(--priority-low)' },
  none: { get label() { return t('tasks.noPriority'); }, get shortLabel() { return t('tasks.none'); }, color: 'var(--priority-none)' },
};
