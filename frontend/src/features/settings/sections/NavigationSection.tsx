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
  const prefs = useNavPrefs();
  const iconScale = useIconScale();
  const [busy, setBusy] = useState(false);

  async function save(next: NavPrefs) {
    writeLocalNavPrefs(next);
    setBusy(true);
    try {
      await updatePreferences({ homePage: next.homePage, navOrder: next.order, navPinned: next.pinned });
      notify('导航设置已同步。');
    } catch (error) {
      notify(`保存导航设置失败：${messageFor(error)}`);
    } finally {
      setBusy(false);
    }
  }

  const stepButton = `${iconButton} active:scale-[0.97] transition-all`;
  return (
    <>
      <SettingsCard id='nav-home-heading' title='默认首页' icon={LayoutList}>
        <div className={field}><span>默认首页（启动打开）</span>
          <CustomSelect ariaLabel='默认首页' value={prefs.homePage} disabled={busy}
            options={homeOptions.map(({ id, label }) => ({ value: id, label }))}
            onChange={(homePage) => void save({ ...prefs, homePage: homePage as HomePage })} />
        </div>
      </SettingsCard>
      <SettingsCard id='nav-bar-heading' title='底部导航栏'>
        <p className={caption}>固定 {minPinned}–{maxPinned} 项到手机底部栏，其余收进「更多」；排序同时作用于桌面侧边栏。</p>
        <ul className='grid gap-1.5'>
          {prefs.order.map((id, index) => {
            const pinned = prefs.pinned.includes(id);
            const locked = pinned ? prefs.pinned.length <= minPinned : prefs.pinned.length >= maxPinned;
            return <li key={id} className='flex items-center gap-1.5 rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] px-2.5 py-1.5'>
              <span className='min-w-0 flex-1 truncate text-13 font-medium text-[color:var(--text-primary)]'>{navLabels[id]}</span>
              <button type='button' aria-pressed={pinned} disabled={busy || locked}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all active:scale-[0.97] disabled:opacity-40 ${pinned ? 'bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] text-[color:var(--accent)]' : 'text-[color:var(--text-secondary)] hover:bg-[color:var(--surface)]'}`}
                onClick={() => void save({ ...prefs, pinned: togglePinned(prefs.pinned, prefs.order, id) })}>{pinned ? '已固定' : '固定'}</button>
              <button type='button' className={stepButton} aria-label={`上移${navLabels[id]}`} disabled={busy || index === 0}
                onClick={() => void save({ ...prefs, order: moveNav(prefs.order, id, -1) })}><ChevronUp size={16 * iconScale} aria-hidden /></button>
              <button type='button' className={stepButton} aria-label={`下移${navLabels[id]}`} disabled={busy || index === prefs.order.length - 1}
                onClick={() => void save({ ...prefs, order: moveNav(prefs.order, id, 1) })}><ChevronDown size={16 * iconScale} aria-hidden /></button>
            </li>;
          })}
        </ul>
        <button type='button' className={quietButton} disabled={busy} onClick={() => void save(defaultNavPrefs)}>
          <RotateCcw size={15 * iconScale} aria-hidden />恢复默认
        </button>
      </SettingsCard>
    </>
  );
}
