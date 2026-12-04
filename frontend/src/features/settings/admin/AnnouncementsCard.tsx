import { useI18n } from '../../../i18n';
import { LoaderCircle, Megaphone, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Announcement, AnnouncementLevel } from '../../../lib/announcements';
import { apiClient } from '../../../runtime';
import { dateLabel, messageFor, type SettingsResult } from '../common';
import { InlineConfirm } from '../components/InlineConfirm';
import { SettingsCard } from '../components/SettingsCard';
import { Toggle } from '../components/Toggle';
import { useInlineConfirm } from '../components/useInlineConfirm';
import { caption, field, iconButton, input, primaryButton, quietButton, securityRow, useIconScale } from '../styles';
import { adminPath, badgeTones, toIsoUtc } from './adminTypes';
import { useAdminList } from './useAdminList';

const levelTone: Record<AnnouncementLevel, keyof typeof badgeTones> = { info: 'accent', warning: 'warn', maintenance: 'danger' };
const levelOptions: AnnouncementLevel[] = ['info', 'warning', 'maintenance'];

export function AnnouncementsCard({ notify }: { notify: SettingsResult }) {
  const { t } = useI18n();
  const iconScale = useIconScale();
  const confirm = useInlineConfirm();
  const { items, status, error, setItems, retry } = useAdminList<Announcement>('/announcements');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [level, setLevel] = useState<AnnouncementLevel>('info');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [dismissible, setDismissible] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusyId('create');
    try {
      const created = await apiClient.request<Announcement>(`${adminPath}/announcements`, {
        method: 'POST',
        json: { title: title.trim(), message: message.trim(), level, starts_at: toIsoUtc(startsAt), ends_at: toIsoUtc(endsAt), is_active: true, dismissible },
      });
      setItems((current) => [created, ...current]);
      setTitle(''); setMessage(''); setLevel('info'); setStartsAt(''); setEndsAt(''); setDismissible(true);
      notify(t('settings.admin.announcements.created'));
    } catch (reason) {
      notify(t('settings.admin.announcements.createError', { message: messageFor(reason) }));
    } finally {
      setBusyId('');
    }
  }

  async function setActive(item: Announcement, isActive: boolean) {
    setBusyId(item.id);
    setRowError(null);
    try {
      const updated = await apiClient.request<Announcement>(`${adminPath}/announcements/${encodeURIComponent(item.id)}`, { method: 'PATCH', json: { is_active: isActive } });
      setItems((current) => current.map((entry) => (entry.id === item.id ? updated : entry)));
    } catch (reason) {
      const text = t('settings.admin.announcements.updateError', { message: messageFor(reason) });
      setRowError({ id: item.id, message: text });
      notify(text);
    } finally {
      setBusyId('');
    }
  }

  async function remove(item: Announcement) {
    setBusyId(item.id);
    setRowError(null);
    try {
      await apiClient.request(`${adminPath}/announcements/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      confirm.cancel();
      notify(t('settings.admin.announcements.deleted'));
    } catch (reason) {
      const text = t('settings.admin.announcements.updateError', { message: messageFor(reason) });
      setRowError({ id: item.id, message: text });
      notify(text);
    } finally {
      setBusyId('');
    }
  }

  const windowLabel = (item: Announcement) => item.starts_at || item.ends_at
    ? t('settings.admin.announcements.window', { from: item.starts_at ? dateLabel(item.starts_at) : '…', to: item.ends_at ? dateLabel(item.ends_at) : '…' })
    : t('settings.admin.announcements.alwaysOn');

  return (
    <SettingsCard id='admin-announcements-heading' title={t('settings.admin.announcements.title')} icon={Megaphone}>
      <form className='grid gap-2.5' onSubmit={(event) => void create(event)}>
        <label className={field}><span>{t('settings.admin.announcements.titleLabel')}</span>
          <input className={input} required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label className={field}><span>{t('settings.admin.announcements.message')}</span>
          <textarea className={input} required rows={2} maxLength={1000} value={message} onChange={(event) => setMessage(event.target.value)} />
        </label>
        <div className='grid gap-2.5 sm:grid-cols-3'>
          <label className={field}><span>{t('settings.admin.announcements.level')}</span>
            <select className={input} value={level} onChange={(event) => setLevel(event.target.value as AnnouncementLevel)}>
              {levelOptions.map((option) => <option key={option} value={option}>{t(`settings.admin.announcements.level.${option}`)}</option>)}
            </select>
          </label>
          <label className={field}><span>{t('settings.admin.announcements.startsAt')}</span>
            <input className={input} type='datetime-local' value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />
          </label>
          <label className={field}><span>{t('settings.admin.announcements.endsAt')}</span>
            <input className={input} type='datetime-local' value={endsAt} onChange={(event) => setEndsAt(event.target.value)} />
          </label>
        </div>
        <Toggle label={t('settings.admin.announcements.dismissible')} checked={dismissible} onChange={setDismissible} />
        <button className={primaryButton} type='submit' disabled={busyId === 'create' || !title.trim() || !message.trim()}>
          {busyId === 'create' ? <LoaderCircle className='animate-spin' size={15 * iconScale} /> : <Plus size={15 * iconScale} />}{t('settings.admin.announcements.create')}
        </button>
      </form>
      {status === 'error' && (
        <div className='flex flex-wrap items-center gap-2'>
          <p className={caption} role='alert'>{t('settings.admin.loadError', { message: error })}</p>
          <button type='button' className={quietButton} onClick={retry}>{t('settings.security.retry')}</button>
        </div>
      )}
      {status === 'ready' && !items.length && <p className={caption}>{t('settings.admin.announcements.empty')}</p>}
      {status === 'ready' && items.length > 0 && (
        <ul>
          {items.map((item) => {
            const confirming = confirm.pendingId === item.id;
            const busy = busyId === item.id;
            return (
              <li key={item.id} className={`${securityRow} flex-wrap`} data-announcement={item.id}>
                <span className='grid min-w-0 flex-1 gap-1'>
                  <span className='flex flex-wrap items-center gap-1.5'>
                    <strong className='text-13 font-medium text-[color:var(--text-primary)]'>{item.title}</strong>
                    <span className={badgeTones[levelTone[item.level]]}>{t(`settings.admin.announcements.level.${item.level}`)}</span>
                  </span>
                  <span className={`${caption} wrap-anywhere`}>{item.message}</span>
                  <span className={caption}>{windowLabel(item)}</span>
                </span>
                {!confirming && (
                  <span className='flex items-center gap-1.5'>
                    <Toggle label={t('settings.admin.announcements.active')} checked={item.is_active} disabled={busy} onChange={(next) => void setActive(item, next)} />
                    <button type='button' className={`${iconButton} hover:text-[#A44F48] dark:hover:text-[#E4958D]`} disabled={busy}
                      aria-label={`${t('settings.admin.announcements.delete')}: ${item.title}`} title={t('settings.admin.announcements.delete')}
                      onClick={() => { setRowError(null); confirm.ask(item.id); }}>
                      <Trash2 size={15 * iconScale} />
                    </button>
                  </span>
                )}
                {confirming && (
                  <InlineConfirm message={t('settings.admin.announcements.deleteWarning')} confirmLabel={t('settings.admin.announcements.confirmDelete')}
                    busyLabel={t('settings.admin.announcements.deleting')} busy={busy} onConfirm={() => void remove(item)} onCancel={confirm.cancel} />
                )}
                {rowError?.id === item.id && <p className='w-full text-xs text-[color:var(--priority-high)]' role='alert'>{rowError.message}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </SettingsCard>
  );
}
