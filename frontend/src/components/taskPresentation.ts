import type { Priority } from '../types';

export const PRIORITY_CONFIG: Record<Priority, { label: string; shortLabel: string; color: string }> = {
  high: { label: '高优先级', shortLabel: '高', color: 'var(--priority-high)' },
  medium: { label: '中优先级', shortLabel: '中', color: 'var(--priority-medium)' },
  low: { label: '低优先级', shortLabel: '低', color: 'var(--priority-low)' },
  none: { label: '无优先级', shortLabel: '无', color: 'var(--priority-none)' },
};
