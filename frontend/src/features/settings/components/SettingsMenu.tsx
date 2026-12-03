import { useI18n } from '../../../i18n';
import { useRef, type KeyboardEvent } from 'react';
import type { VisibleGroup } from '../nav/settingsNav';
import type { SectionId } from '../sections';
import type { SectionSummary } from '../summary/getSectionSummary';
import { caption } from '../styles';
import { SettingsEntryRow } from './SettingsEntryRow';

export function SettingsMenu({ groups, selected, summaries, onSelect }: {
  groups: VisibleGroup[];
  selected: SectionId;
  summaries: Partial<Record<SectionId, SectionSummary>>;
  onSelect: (id: SectionId) => void;
}) {
  const { t } = useI18n();
  const refs = useRef(new Map<SectionId, HTMLButtonElement>());
  const order = groups.flatMap((group) => group.items.map((item) => item.id));

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const index = order.indexOf(selected);
    let next = -1;
    if (event.key === 'ArrowDown') next = Math.min(order.length - 1, index + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, index - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = order.length - 1;
    if (next < 0) return;
    event.preventDefault();
    const id = order[next];
    if (!id) return;
    onSelect(id);
    refs.current.get(id)?.focus();
  }

  return (
    <nav aria-label={t('settings.sections')} className='grid h-full min-h-0 content-start gap-3 overflow-y-auto overscroll-contain pr-1' onKeyDown={onKeyDown}>
      {groups.map((group) => (
        <div key={group.group} className='grid gap-1'>
          <p className={`px-3 tracking-wide ${caption}`}>{group.label}</p>
          {group.items.map((meta) => (
            <SettingsEntryRow key={meta.id} menu meta={meta} summary={summaries[meta.id]} selected={meta.id === selected}
              tabIndex={meta.id === selected ? 0 : -1}
              buttonRef={(node) => { if (node) refs.current.set(meta.id, node); else refs.current.delete(meta.id); }}
              onSelect={() => onSelect(meta.id)} />
          ))}
        </div>
      ))}
    </nav>
  );
}
