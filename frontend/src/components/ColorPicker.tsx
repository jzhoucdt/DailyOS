import { useI18n, t } from '../i18n';
import { demoLocalKey } from '../demo/demoMode';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus } from 'lucide-react';

export const QUICK_COLORS = ['#F86058', '#FA983A', '#FBCB2A', '#DDE54A', '#2DBE60', '#5A4FD8', '#7B75F5'] as const;

export const COLOR_PALETTES: { name: string; colors: string[] }[] = [
  { get name() { return t('settings.colorPicker.pastel'); }, colors: ['#F8BBD0', '#FFCCBC', '#FFE0B2', '#FFF59D', '#C8E6C9', '#B2EBF2', '#BBDEFB', '#D1C4E9'] },
  { get name() { return t('settings.colorPicker.morandi'); }, colors: ['#B5838D', '#C9ADA7', '#B8A99A', '#A3A380', '#8A9A8B', '#7D8E95', '#8E8DA8', '#9C8AA5'] },
  { get name() { return t('settings.colorPicker.rococo'); }, colors: ['#D4A5A5', '#E3C16F', '#C99B7A', '#9DB4A0', '#8FB1C9', '#A58FBA', '#C98FA7', '#B9A27C'] },
  { get name() { return t('settings.colorPicker.classic'); }, colors: ['#E54D42', '#F59E0B', '#EAB308', '#2DBE60', '#06B6D4', '#5A4FD8', '#8B5CF6', '#6B717A'] },
  { get name() { return t('settings.colorPicker.memphis'); }, colors: ['#FF4F8B', '#FF8A00', '#FFD500', '#00D1A0', '#00B8FF', '#5B4BFF', '#B84DFF', '#16171A'] },
];

const RECENT_KEY = demoLocalKey('dailyos:recent-colors');
const HEX = /^#[0-9a-f]{6}$/i;
const known = new Set<string>([...QUICK_COLORS, ...COLOR_PALETTES.flatMap((palette) => palette.colors)].map((color) => color.toLowerCase()));
const wheel = 'conic-gradient(from 0deg, #F86058, #FA983A, #FBCB2A, #DDE54A, #2DBE60, #5A4FD8, #7B75F5, #F86058)';
const focusRing = 'outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)]';

function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string' && HEX.test(item)).slice(0, 8) : [];
  } catch {
    return [];
  }
}

function saveRecent(list: string[]) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

function Swatch({ color, on, small, onPick }: { color: string; on: boolean; small?: boolean; onPick: (color: string) => void }) {
  const { t } = useI18n();
  return (
    <button type='button' aria-label={t('settings.colorPicker.choose', { color })} aria-pressed={on} onClick={() => onPick(color)}
      className={`grid ${small ? 'size-6' : 'size-7'} place-items-center rounded-full text-white transition-transform active:scale-[0.95] ${focusRing}`}
      style={{ backgroundColor: color, boxShadow: on ? `0 0 0 2px #FFFFFF, 0 0 0 4px ${color}` : undefined }}>
      {on && <Check className='w-3.5 h-3.5 drop-shadow' />}
    </button>
  );
}

interface Props {
  value: string;
  onChange: (color: string) => void;
  label?: string;
}

const POP_W = 280;
const POP_H = 340;
const clampPos = (next: number, max: number) => Math.max(12, Math.min(next, max));

export function ColorPicker({ value, onChange, label }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const [pos, setPos] = useState({ left: 12, top: 12 });
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const current = value.toLowerCase();
  const isCustom = HEX.test(current) && !known.has(current);
  const inQuick = QUICK_COLORS.some((color) => color.toLowerCase() === current);
  const customs = isCustom && !recent.includes(current) ? [current, ...recent] : recent;

  const close = () => {
    setOpen(false);
    if (!isCustom) return;
    const next = [current, ...recent.filter((color) => color !== current)].slice(0, 8);
    setRecent(next);
    saveRecent(next);
  };

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const button = trigger.current;
      if (!button) return;
      const rect = button.getBoundingClientRect();
      const width = Math.min(POP_W, window.innerWidth - 24);
      const height = Math.min(popover.current?.offsetHeight || POP_H, window.innerHeight - 24);
      const spaceBelow = window.innerHeight - rect.bottom - 8;
      const top = spaceBelow >= height || spaceBelow >= rect.top - 8 ? rect.bottom + 8 : rect.top - height - 8;
      const left = clampPos(rect.right - width, window.innerWidth - width - 12);
      const clampedTop = clampPos(top, window.innerHeight - height - 12);
      setPos((prev) => (prev.left === left && prev.top === clampedTop ? prev : { left, top: clampedTop }));
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.stopImmediatePropagation();
      close();
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (trigger.current?.contains(target) || popover.current?.contains(target))) return;
      close();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
    };
  });

  return (
    <div className='relative' role='group' aria-label={label ?? t('settings.colorPicker.color')}>
      <div className='flex flex-wrap items-center gap-2.5'>
        {QUICK_COLORS.map((color) => <Swatch key={color} color={color} on={color.toLowerCase() === current} onPick={onChange} />)}
        <button ref={trigger} type='button' aria-label={t('settings.colorPicker.more')} aria-haspopup='dialog' aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}
          className={`grid size-7 place-items-center rounded-full transition-transform active:scale-[0.95] ${focusRing}`}
          style={{ background: wheel, boxShadow: !inQuick ? `0 0 0 2px #FFFFFF, 0 0 0 4px ${value}` : undefined }}>
          {!inQuick && <Check className='w-3.5 h-3.5 text-white drop-shadow' />}
        </button>
      </div>
      {open && createPortal(
          <div ref={popover} role='dialog' aria-label={t('settings.colorPicker.more')} style={{ left: pos.left, top: pos.top, width: POP_W, maxWidth: 'calc(100vw - 24px)' }} className='fixed z-[9999] max-h-[calc(100dvh-24px)] overflow-y-auto space-y-3 rounded-2xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-3.5 shadow-xl'>
            {COLOR_PALETTES.map((palette) => (
              <div key={palette.colors[0]} className='space-y-1.5'>
                <div className='text-11 font-medium text-[color:var(--text-muted)]'>{palette.name}</div>
                <div className='flex items-center justify-between'>
                  {palette.colors.map((color) => <Swatch key={color} small color={color} on={color.toLowerCase() === current} onPick={onChange} />)}
                </div>
              </div>
            ))}
            <div className='space-y-1.5'>
              <div className='text-11 font-medium text-[color:var(--text-muted)]'>{t('settings.colorPicker.custom')}</div>
              <div className='flex flex-wrap items-center gap-2'>
                <button type='button' aria-label={t('settings.colorPicker.custom')} onClick={() => input.current?.click()}
                  className={`grid size-6 place-items-center rounded-full border border-dashed border-[#A9ADB6] dark:border-[color:var(--text-muted)] text-[color:var(--text-secondary)] hover:border-[color:var(--accent)] hover:text-[color:var(--accent)] transition-colors ${focusRing}`}>
                  <Plus className='w-3.5 h-3.5' />
                </button>
                <input ref={input} type='color' value={HEX.test(value) ? value : '#5A4FD8'} onChange={(event) => onChange(event.target.value.toUpperCase())}
                  aria-label={t('settings.colorPicker.chooseCustom')} tabIndex={-1} className='sr-only' />
                {customs.map((color) => <Swatch key={color} small color={color} on={color === current} onPick={onChange} />)}
              </div>
            </div>
          </div>,
        document.body,
      )}
    </div>
  );
}
