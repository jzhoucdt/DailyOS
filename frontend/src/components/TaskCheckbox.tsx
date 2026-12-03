import { useI18n } from '../i18n';
import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { Priority } from '../types';
import { PRIORITY_CONFIG } from './taskPresentation';

interface TaskCheckboxProps {
  checked: boolean;
  priority: Priority;
  onChange: (e: React.MouseEvent) => void;
  size?: 'sm' | 'md';
  label?: string;
  abandoned?: boolean;
}

export const TaskCheckbox: React.FC<TaskCheckboxProps> = ({
  checked,
  priority,
  onChange,
  size = 'md',
  label,
  abandoned = false,
}) => {
  const { t } = useI18n();
  const color = PRIORITY_CONFIG[priority].color;
  const dim = size === 'sm' ? 'w-[calc(18*var(--u))] h-[calc(18*var(--u))]' : 'w-5 h-5';
  const reduced = useReducedMotion();

  return (
    <motion.button
      type="button"
      onClick={onChange}
      aria-label={label ?? t('tasks.completeTask')}
      aria-pressed={checked}
      whileTap={reduced ? undefined : { scale: 0.88 }}
      animate={checked && !reduced ? { scale: [0.82, 1.12, 1] } : { scale: 1 }}
      transition={{ duration: reduced ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
      className={`group relative flex items-center justify-center rounded-full transition-colors duration-150 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--surface)] ${dim}`}
      style={{
        borderWidth: '1.75px',
        borderStyle: 'solid',
        borderColor: abandoned ? 'var(--priority-none)' : checked ? '#2DBE60' : color,
        backgroundColor: checked ? '#2DBE60' : 'transparent',
      }}
    >
      {abandoned ? (
        <svg
          viewBox="0 0 14 14"
          className="w-2.5 h-2.5 text-[color:var(--text-muted)]"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M3.5 3.5L10.5 10.5M10.5 3.5L3.5 10.5" />
        </svg>
      ) : checked ? (
        <svg
          viewBox="0 0 14 14"
          className="w-3 h-3 text-white"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <motion.path
            d="M2.75 7.25L5.75 10.25L11.25 4.25"
            initial={reduced ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduced ? 0 : 0.22, ease: 'easeOut' }}
          />
        </svg>
      ) : (
        <span
          className="w-2 h-2 rounded-full opacity-0 group-hover:opacity-25 transition-opacity"
          style={{ backgroundColor: color }}
        />
      )}
    </motion.button>
  );
};
