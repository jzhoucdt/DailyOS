import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

interface CustomSelectProps<T extends string = string> {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  id?: string;
  ariaLabel?: string;
  className?: string;
}

const MENU_MAX = 256;
const ITEM_H = 40;

const triggerBase = 'flex w-full min-w-0 items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-13 font-normal text-left text-[color:var(--text-primary)] hover:border-[#DEE0E3] dark:hover:border-[#423F39] focus:outline-none focus-visible:border-[color:var(--accent)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed';

export function CustomSelect<T extends string = string>({ value, options, onChange, disabled, id, ariaLabel, className = '' }: CustomSelectProps<T>) {
  const uid = useId();
  const listId = `${uid}-list`;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [placement, setPlacement] = useState<{ up: boolean; maxHeight: number }>({ up: false, maxHeight: MENU_MAX });

  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = options[selectedIndex];

  function step(from: number, dir: 1 | -1) {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) if (!options[i]?.disabled) return i;
    return from;
  }
  function firstEnabled() { return options.findIndex((option) => !option.disabled); }
  function lastEnabled() { for (let i = options.length - 1; i >= 0; i--) if (!options[i]?.disabled) return i; return -1; }

  function openMenu() {
    if (disabled) return;
    setActive(selectedIndex >= 0 ? selectedIndex : firstEnabled());
    setOpen(true);
  }
  function closeMenu() { setOpen(false); }
  function choose(index: number) {
    const option = options[index];
    if (!option || option.disabled) return;
    closeMenu();
    if (option.value !== value) onChange(option.value);
  }

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const desired = Math.min(options.length * ITEM_H + 8, MENU_MAX);
    const up = below < desired && above > below;
    setPlacement({ up, maxHeight: Math.max(120, Math.min(MENU_MAX, up ? above : below)) });
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) closeMenu();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (open && disabled) closeMenu();
  }, [open, disabled]);

  useEffect(() => {
    if (!open || active < 0) return;
    (listRef.current?.children[active] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) { event.preventDefault(); openMenu(); }
      return;
    }
    switch (event.key) {
      case 'ArrowDown': event.preventDefault(); setActive((i) => step(i, 1)); break;
      case 'ArrowUp': event.preventDefault(); setActive((i) => step(i, -1)); break;
      case 'Home': event.preventDefault(); setActive(firstEnabled()); break;
      case 'End': event.preventDefault(); setActive(lastEnabled()); break;
      case 'Enter': case ' ': event.preventDefault(); choose(active); break;
      case 'Escape': event.preventDefault(); event.stopPropagation(); closeMenu(); break;
      case 'Tab': closeMenu(); break;
      default: break;
    }
  }

  return (
    <div ref={rootRef} className={`relative min-w-0 ${className}`}>
      <button ref={triggerRef} id={id} type='button' role='combobox' aria-haspopup='listbox' aria-expanded={open}
        aria-controls={listId} aria-label={ariaLabel} disabled={disabled}
        aria-activedescendant={open && active >= 0 ? `${uid}-opt-${active}` : undefined}
        className={`${triggerBase} ${open ? 'border-[color:var(--accent)]' : ''}`}
        onClick={() => (open ? closeMenu() : openMenu())} onKeyDown={onKeyDown}>
        <span className='min-w-0 flex-1 truncate'>{selected?.label ?? ''}</span>
        <ChevronDown size={16} aria-hidden className={`shrink-0 text-[color:var(--text-muted)] transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul ref={listRef} id={listId} role='listbox' aria-label={ariaLabel} tabIndex={-1}
          style={{ maxHeight: placement.maxHeight }}
          className={`absolute left-0 right-0 z-50 overflow-y-auto overscroll-contain rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-1 shadow-[var(--card-shadow)] animate-fade-in ${placement.up ? 'bottom-full mb-1.5' : 'top-full mt-1.5'}`}>
          {options.map((option, index) => {
            const isSelected = option.value === value;
            const isActive = index === active;
            return (
              <li key={option.value} id={`${uid}-opt-${index}`} role='option' aria-selected={isSelected} aria-disabled={option.disabled || undefined}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => !option.disabled && setActive(index)}
                onClick={() => choose(index)}
                className={`flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-13 transition-colors ${option.disabled ? 'cursor-not-allowed opacity-40' : ''} ${isSelected ? 'bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] font-medium text-[color:var(--accent)]' : isActive ? 'bg-[color:var(--surface-hover)] text-[color:var(--text-primary)]' : 'text-[color:var(--text-primary)]'}`}>
                <span className='min-w-0 flex-1 truncate'>{option.label}</span>
                {isSelected && <Check size={15} aria-hidden className='shrink-0' />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
