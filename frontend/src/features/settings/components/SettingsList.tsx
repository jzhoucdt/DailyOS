import { useI18n } from '../../../i18n';
import type { VisibleGroup } from '../nav/settingsNav';
import type { SectionId } from '../sections';
import type { SectionSummary } from '../summary/getSectionSummary';
import { cardClass, caption } from '../styles';
import { SettingsEntryRow } from './SettingsEntryRow';

export function SettingsList({ groups, summaries, onOpen }: {
  groups: VisibleGroup[];
  summaries: Partial<Record<SectionId, SectionSummary>>;
  onOpen: (id: SectionId) => void;
}) {
  const { t } = useI18n();
  return (
    <div className='grid gap-4' role='list' aria-label={t('settings.sections')}>
      {groups.map((group) => (
        <div key={group.group} className='grid gap-1.5' role='listitem'>
          <p className={`px-1 tracking-wide ${caption}`}>{group.label}</p>
          <div className={`${cardClass} !space-y-0 !p-1`}>
            {group.items.map((meta) => (
              <SettingsEntryRow key={meta.id} meta={meta} summary={summaries[meta.id]} onSelect={() => onOpen(meta.id)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
