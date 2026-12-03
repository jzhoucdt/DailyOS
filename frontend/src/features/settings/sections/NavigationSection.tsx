import { useI18n } from '../../../i18n';
import { ChevronDown, ChevronUp, LayoutList, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { caption, field, iconButton, quietButton, useIconScale } from '../styles';
import { CustomSelect } from '../../../components/ui/CustomSelect';
import { updatePreferences } from '../../../runtime';
import {
  defaultNavPrefs, homeOptions, maxPinned, minPinned, moveNav, navLabels, togglePinned, writeLocalNavPrefs,
  type HomePage, type NavPrefs,
} from '../../navigation/navPrefs';
import { useNavPrefs } from '../../navigation/useNavPrefs';

export function NavigationSection({ notify }: { notify: SettingsResult }) {
  const { t } = useI18n();
  const prefs = useNavPrefs();
  const iconScale = useIconScale();
  const [busy, setBusy] = useState(false);

  async function save(next: NavPrefs) {
    writeLocalNavPrefs(next);
    setBusy(true);
    try {
      await updatePreferences({ homePage: next.homePage, navOrder: next.order, navPinned: next.pinned });
      notify(t('settings.navigation.synced'));
    } catch (error) {
      notify(t('settings.navigation.saveError', { message: messageFor(error) }));
    } finally {
      setBusy(false);
    }
  }

  const stepButton = `${iconButton} active:scale-[0.97] transition-all`;
  return (
    <>
      <SettingsCard id='nav-home-heading' title={t('settings.navigation.home')} icon={LayoutList}>
        <div className={field}><span>{t('settings.navigation.homeAtStartup')}</span>
          <CustomSelect ariaLabel={t('settings.navigation.home')} value={prefs.homePage} disabled={busy}
            options={homeOptions.map(({ id, label }) => ({ value: id, label }))}
            onChange={(homePage) => void save({ ...prefs, homePage: homePage as HomePage })} />
        </div>
      </SettingsCard>
      <SettingsCard id='nav-bar-heading' title={t('settings.navigation.bottomNav')}>
        <p className={caption}>{t('settings.navigation.pinDescription', { min: minPinned, max: maxPinned })}</p>
        <ul className='grid gap-1.5'>
          {prefs.order.map((id, index) => {
            const pinned = prefs.pinned.includes(id);
            const locked = pinned ? prefs.pinned.length <= minPinned : prefs.pinned.length >= maxPinned;
            return <li key={id} className='flex items-center gap-1.5 rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] px-2.5 py-1.5'>
              <span className='min-w-0 flex-1 truncate text-13 font-medium text-[color:var(--text-primary)]'>{navLabels[id]}</span>
              <button type='button' aria-pressed={pinned} disabled={busy || locked}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all active:scale-[0.97] disabled:opacity-40 ${pinned ? 'bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] text-[color:var(--accent)]' : 'text-[color:var(--text-secondary)] hover:bg-[color:var(--surface)]'}`}
                onClick={() => void save({ ...prefs, pinned: togglePinned(prefs.pinned, prefs.order, id) })}>{pinned ? t('settings.navigation.pinned') : t('settings.navigation.pin')}</button>
              <button type='button' className={stepButton} aria-label={t('settings.navigation.moveUp', { name: navLabels[id] })} disabled={busy || index === 0}
                onClick={() => void save({ ...prefs, order: moveNav(prefs.order, id, -1) })}><ChevronUp size={16 * iconScale} aria-hidden /></button>
              <button type='button' className={stepButton} aria-label={t('settings.navigation.moveDown', { name: navLabels[id] })} disabled={busy || index === prefs.order.length - 1}
                onClick={() => void save({ ...prefs, order: moveNav(prefs.order, id, 1) })}><ChevronDown size={16 * iconScale} aria-hidden /></button>
            </li>;
          })}
        </ul>
        <button type='button' className={quietButton} disabled={busy} onClick={() => void save(defaultNavPrefs)}>
          <RotateCcw size={15 * iconScale} aria-hidden />{t('settings.navigation.reset')}
        </button>
      </SettingsCard>
    </>
  );
}
