import { useI18n } from '../../../i18n';
import { UsersRound } from 'lucide-react';
import { useState } from 'react';
import { apiClient } from '../../../runtime';
import { dateLabel, messageFor, type SettingsResult } from '../common';
import { InlineConfirm } from '../components/InlineConfirm';
import { SettingsCard } from '../components/SettingsCard';
import { useInlineConfirm } from '../components/useInlineConfirm';
import { caption, quietButton, securityRow } from '../styles';
import { adminPath, badgeTones, type AdminUser } from './adminTypes';
import type { AuthUser } from './useCurrentUser';
import { useAdminList } from './useAdminList';

type Field = 'is_admin' | 'is_active';

export function UsersCard({ notify, currentUser }: { notify: SettingsResult; currentUser?: AuthUser }) {
  const { t } = useI18n();
  const confirm = useInlineConfirm();
  const { items, status, error, setItems, retry } = useAdminList<AdminUser>('/users');
  const [busyKey, setBusyKey] = useState('');
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const activeAdminCount = items.filter((user) => user.is_admin && user.is_active).length;

  async function apply(user: AdminUser, field: Field) {
    setBusyKey(`${user.id}:${field}`);
    setRowError(null);
    try {
      const updated = await apiClient.request<AdminUser>(`${adminPath}/users/${encodeURIComponent(user.id)}`, {
        method: 'PATCH', json: { [field]: !user[field] },
      });
      setItems((current) => current.map((item) => (item.id === user.id ? updated : item)));
      confirm.cancel();
      notify(t('settings.admin.users.updated'));
    } catch (reason) {
      const message = t('settings.admin.users.updateError', { message: messageFor(reason) });
      setRowError({ id: user.id, message });
      notify(message);
    } finally {
      setBusyKey('');
    }
  }

  return (
    <SettingsCard id='admin-users-heading' title={t('settings.admin.users.title')} icon={UsersRound}>
      {status === 'error' && (
        <div className='flex flex-wrap items-center gap-2'>
          <p className={caption} role='alert'>{t('settings.admin.loadError', { message: error })}</p>
          <button type='button' className={quietButton} onClick={retry}>{t('settings.security.retry')}</button>
        </div>
      )}
      {status === 'ready' && !items.length && <p className={caption}>{t('settings.admin.users.empty')}</p>}
      {status === 'ready' && items.length > 0 && (
        <ul>
          {items.map((user) => {
            const isSelf = user.id === currentUser?.id;
            const isLastAdmin = activeAdminCount <= 1 && user.is_admin && user.is_active;
            const blockAdmin = isLastAdmin;
            const blockActive = isSelf || isLastAdmin;
            const hint = isSelf ? t('settings.admin.users.selfHint') : isLastAdmin ? t('settings.admin.users.lastAdminHint') : '';
            const adminKey = `${user.id}:is_admin`;
            const activeKey = `${user.id}:is_active`;
            const pending = confirm.pendingId;
            const confirming = pending === adminKey || pending === activeKey;
            const field: Field = pending === adminKey ? 'is_admin' : 'is_active';
            const message = field === 'is_admin'
              ? t(user.is_admin ? 'settings.admin.users.confirmDemote' : 'settings.admin.users.confirmPromote')
              : t(user.is_active ? 'settings.admin.users.confirmDisable' : 'settings.admin.users.confirmEnable');
            return (
              <li key={user.id} className={`${securityRow} flex-wrap`} data-user={user.id}>
                <span className='grid min-w-0 flex-1 gap-1'>
                  <span className='flex flex-wrap items-center gap-1.5'>
                    <strong className='truncate text-13 font-medium text-[color:var(--text-primary)]'>{user.username || user.email || t('settings.admin.users.unnamed')}</strong>
                    {user.is_admin && <span className={badgeTones.accent}>{t('settings.admin.users.admin')}</span>}
                    <span className={user.is_active ? badgeTones.ok : badgeTones.danger}>{user.is_active ? t('settings.admin.users.active') : t('settings.admin.users.disabled')}</span>
                  </span>
                  <span className={`flex flex-wrap items-center gap-x-2 ${caption}`}>
                    {user.username && user.email && <span className='wrap-anywhere'>{user.email}</span>}
                    <span>{t('settings.admin.users.source', { code: user.invited_by_code ?? t('settings.admin.users.noSource') })}</span>
                    <span>{t('settings.admin.users.createdAt', { date: dateLabel(user.created_at) })}</span>
                  </span>
                  {hint && <span className={caption} data-hint='guardrail'>{hint}</span>}
                </span>
                {!confirming && (
                  <span className='flex flex-wrap gap-1.5'>
                    <button type='button' className={quietButton} disabled={blockAdmin || Boolean(busyKey)} title={blockAdmin ? hint : undefined}
                      onClick={() => { setRowError(null); confirm.ask(adminKey); }}>
                      {user.is_admin ? t('settings.admin.users.demote') : t('settings.admin.users.promote')}
                    </button>
                    <button type='button' className={quietButton} disabled={blockActive || Boolean(busyKey)} title={blockActive ? hint : undefined}
                      onClick={() => { setRowError(null); confirm.ask(activeKey); }}>
                      {user.is_active ? t('settings.admin.users.disable') : t('settings.admin.users.enable')}
                    </button>
                  </span>
                )}
                {confirming && (
                  <InlineConfirm message={message} confirmLabel={t('settings.admin.users.confirm')} busyLabel={t('settings.admin.users.working')}
                    busy={busyKey === pending} onConfirm={() => void apply(user, field)} onCancel={confirm.cancel} />
                )}
                {rowError?.id === user.id && <p className='w-full text-xs text-[color:var(--priority-high)]' role='alert'>{rowError.message}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </SettingsCard>
  );
}
