import { useEffect } from 'react';

const feedbackClass = 'sticky top-0 z-10 mx-auto mb-3 w-fit max-w-full rounded-xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] px-3.5 py-2 text-xs text-[color:var(--text-primary)] animate-fade-in';

export function SettingFeedback({ value, onClose }: { value?: string; onClose: () => void }) {
  useEffect(() => {
    if (!value) return undefined;
    const timer = window.setTimeout(onClose, 4200);
    return () => window.clearTimeout(timer);
  }, [value, onClose]);
  return value ? <p className={feedbackClass} role='status'>{value}</p> : null;
}
