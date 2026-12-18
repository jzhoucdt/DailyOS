import { useI18n } from '../i18n';
import type { ComponentType } from 'react';
import { Ban, Plus, Settings2 } from 'lucide-react';
import type { ListId } from '../types';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';

export interface DrawerSmartItem { id: ListId; label: string; count: number; icon: ComponentType<{ className?: string }> }
export interface DrawerTag { id: string; label: string; color: string | null; count: number }
export interface DrawerProject { id: string; name: string; color: string; count: number }

interface Props {
  open: boolean;
  onClose: () => void;
  userName: string;
  avatarUrl: string;
  avatarCustom: boolean;
  onOpenSettings: () => void;
  smartItems: DrawerSmartItem[];
  tags: DrawerTag[];
  projects: DrawerProject[];
  abandonedCount: number;
  activeList: ListId;
  activeTagLabel?: string;
  onSelectList: (id: ListId) => void;
  onAddTag: () => void;
  onAddProject: () => void;
}

const row = (active: boolean) => `w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-14-5 active:scale-[0.99] transition-colors ${active ? 'bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] text-[color:var(--accent)] font-medium' : 'text-[color:var(--text-primary)]'}`;
const count = 'text-xs tabular-nums text-[color:var(--text-muted)] shrink-0';
const divider = 'my-2 border-t border-[color:var(--border-hairline)]';

function SectionTitle({ title, onAdd, label }: { title: string; onAdd?: () => void; label?: string }) {
  return (
    <div className="flex items-center justify-between px-3 pt-2 pb-1 text-12 font-medium text-[color:var(--text-muted)]">
      <span>{title}</span>
      {onAdd && <button type="button" onClick={onAdd} aria-label={label} className="grid size-7 place-items-center rounded-lg active:bg-[color:var(--surface-hover)]"><Plus className="w-4 h-4" /></button>}
    </div>
  );
}

export function MobileNavDrawer({ open, onClose, userName, avatarUrl, avatarCustom, onOpenSettings, smartItems, tags, projects, abandonedCount, activeList, activeTagLabel, onSelectList, onAddTag, onAddProject }: Props) {
  const { t } = useI18n();
  useCloseTopOverlay(open, onClose);
  const backdrop = useBackdropDismiss(open, onClose);
  const pick = (id: ListId) => { onSelectList(id); onClose(); };
  return (
    <div className={`fixed inset-0 z-[50] ${open ? '' : 'pointer-events-none'}`} inert={!open} aria-hidden={!open}>
      <div {...backdrop} aria-hidden="true" className={`absolute inset-0 bg-[color:color-mix(in_srgb,var(--text-primary)_40%,transparent)] backdrop-blur-[2px] transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0'}`} />
      <aside role="dialog" aria-label={t('views.nav.menu')} className={`absolute inset-y-0 left-0 w-[82%] max-w-[320px] flex flex-col bg-[color:var(--surface)] shadow-2xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-transform duration-250 ease-out ${open ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex items-center gap-3 px-4 pt-4 pb-3">
          <div className="w-10 h-10 rounded-full overflow-hidden ring-1 ring-[color:var(--border-hairline)] shrink-0">
            <img src={avatarUrl} alt="" className={`w-full h-full object-cover ${avatarCustom ? '' : 'scale-[1.22] object-[42%_30%]'}`} />
          </div>
          <div className="flex-1 min-w-0 text-15 font-semibold text-[color:var(--text-primary)] truncate">{userName}</div>
          <button type="button" onClick={() => { onOpenSettings(); onClose(); }} aria-label={t('views.nav.settings')} className="grid size-9 place-items-center rounded-xl text-[color:var(--text-secondary)] active:bg-[color:var(--surface-hover)]"><Settings2 className="w-[calc(18*var(--u))] h-[calc(18*var(--u))]" /></button>
        </div>
        <nav className="flex-1 min-h-0 overflow-y-auto px-2 pb-4 [scrollbar-width:none]">
          {smartItems.map(({ id, label, count: n, icon: Icon }) => (
            <button key={String(id)} type="button" onClick={() => pick(id)} className={row(!activeTagLabel && activeList === id)}>
              <span className="flex items-center gap-3 min-w-0"><Icon className="w-[calc(18*var(--u))] h-[calc(18*var(--u))] shrink-0" /><span className="truncate">{label}</span></span>
              <span className={count}>{n}</span>
            </button>
          ))}
          <div className={divider} />
          <SectionTitle title={t('views.nav.tags')} onAdd={() => { onAddTag(); onClose(); }} label={t('views.nav.addTag')} />
          {tags.map((tag) => (
            <button key={tag.id} type="button" onClick={() => pick(`tag:${tag.label}`)} className={row(activeTagLabel === tag.label)}>
              <span className="flex items-center gap-3 min-w-0"><span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tag.color ?? '#8F959E' }} /><span className="truncate">{tag.label.replace(/^#/, '')}</span></span>
              <span className={count}>{tag.count}</span>
            </button>
          ))}
          {tags.length === 0 && <div className="px-3 py-1.5 text-xs text-[color:var(--text-muted)]">{t('views.nav.noTags')}</div>}
          <div className={divider} />
          <SectionTitle title={t('views.nav.myLists')} onAdd={() => { onAddProject(); onClose(); }} label={t('views.nav.addList')} />
          {projects.map((project) => (
            <button key={project.id} type="button" onClick={() => pick(project.id)} className={row(!activeTagLabel && activeList === project.id)}>
              <span className="flex items-center gap-3 min-w-0"><span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: project.color }} /><span className="truncate">{project.name}</span></span>
              <span className={count}>{project.count}</span>
            </button>
          ))}
          {projects.length === 0 && <div className="px-3 py-1.5 text-xs text-[color:var(--text-muted)]">{t('views.nav.noLists')}</div>}
          <div className={divider} />
          <button type="button" onClick={() => pick('abandoned')} className={row(!activeTagLabel && activeList === 'abandoned')}>
            <span className="flex items-center gap-3 min-w-0"><Ban className="w-[calc(18*var(--u))] h-[calc(18*var(--u))] shrink-0" /><span>{t('views.nav.abandoned')}</span></span>
            <span className={count}>{abandonedCount}</span>
          </button>
        </nav>
      </aside>
    </div>
  );
}
