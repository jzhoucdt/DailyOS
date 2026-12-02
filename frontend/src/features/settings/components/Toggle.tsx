const labelClass = 'flex w-full cursor-pointer items-center justify-between gap-2.5 py-2 text-13 font-medium text-[color:var(--text-primary)] has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50';
const trackClass = 'relative h-5 w-9 shrink-0 rounded-full bg-[#E6E7EB] dark:bg-[#423F39] transition-colors peer-checked:bg-[#2DBE60] peer-focus-visible:ring-2 peer-focus-visible:ring-[color:var(--accent)] peer-focus-visible:ring-offset-2 peer-checked:after:translate-x-4 after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white after:shadow-sm after:transition-transform';

export function Toggle({ label, checked, onChange, disabled }: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={labelClass}>
      <span>{label}</span>
      <input className='peer sr-only' type='checkbox' role='switch' checked={checked} disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)} />
      <span className={trackClass} aria-hidden />
    </label>
  );
}
