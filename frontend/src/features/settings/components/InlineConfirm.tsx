import { caption, dangerButton, quietButton } from '../styles';

export function InlineConfirm({ message, confirmLabel, busyLabel, busy, onConfirm, onCancel }: {
  message: string;
  confirmLabel: string;
  busyLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div role='group' aria-label='确认操作' className='grid w-full gap-2 rounded-xl border border-[color:color-mix(in_srgb,var(--priority-high)_30%,transparent)] bg-[color:color-mix(in_srgb,var(--priority-high)_5%,transparent)] p-3'>
      <p className={caption}>{message}</p>
      <div className='flex flex-wrap gap-2'>
        <button type='button' className={dangerButton} disabled={busy} onClick={onConfirm}>{busy ? busyLabel : confirmLabel}</button>
        <button type='button' className={quietButton} disabled={busy} onClick={onCancel}>取消</button>
      </div>
    </div>
  );
}
