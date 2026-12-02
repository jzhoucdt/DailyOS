import { ChevronRight } from 'lucide-react';
import type { Ref } from 'react';
import type { SectionMeta } from '../sections';
import type { SectionSummary } from '../summary/getSectionSummary';
import { caption, focusRing, minRow, useIconScale } from '../styles';

const toneDot = { normal: '', warn: 'bg-[color:var(--accent)]', danger: 'bg-[color:var(--priority-high)]' } as const;
const toneText = { normal: '', warn: 'text-[color:var(--accent)]', danger: 'text-[color:var(--priority-high)]' } as const;
const hover = 'hover:bg-[color:var(--surface-hover)]';

export function SettingsEntryRow({ meta, summary, selected = false, menu = false, tabIndex, buttonRef, onSelect }: {
  meta: SectionMeta;
  summary?: SectionSummary;
  selected?: boolean;
  /** Compact desktop menu row: no summary text, no chevron. */
  menu?: boolean;
  tabIndex?: number;
  buttonRef?: Ref<HTMLButtonElement>;
  onSelect: () => void;
}) {
  const iconScale = useIconScale();
  const Icon = meta.icon;
  const tone = summary?.tone ?? 'normal';
  const look = menu
    ? `relative rounded-xl px-3 py-2 text-sm ${selected ? 'bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] font-semibold text-[color:var(--text-primary)]' : `font-medium text-[color:var(--text-primary)] ${hover}`}`
    : `px-4 py-2.5 text-base font-medium text-[color:var(--text-primary)] ${hover}`;
  return (
    <button type='button' ref={buttonRef} data-section={meta.id} tabIndex={tabIndex}
      aria-current={selected ? 'page' : undefined}
      className={`flex w-full min-w-0 items-center gap-3 text-left transition-colors ${minRow} ${focusRing} ${look}`}
      onClick={onSelect}>
      {menu && selected && <span className='absolute inset-y-2 left-0 w-0.5 rounded-full bg-[color:var(--accent)]' aria-hidden />}
      <Icon size={22 * iconScale} className='shrink-0 text-[color:var(--accent)]' aria-hidden />
      <span className='grid min-w-0 flex-1 gap-0.5'>
        <span className='truncate'>{meta.title}</span>
        {!menu && summary?.text && <span className={`truncate ${caption} ${toneText[tone]}`}>{summary.text}</span>}
      </span>
      {menu && tone !== 'normal' && <span className={`size-2 shrink-0 rounded-full ${toneDot[tone]}`} role='img' aria-label={summary?.text} />}
      {!menu && <ChevronRight size={18 * iconScale} className='shrink-0 text-[color:var(--text-muted)]' aria-hidden />}
    </button>
  );
}
