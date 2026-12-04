import { useI18n } from '../../../i18n';
import { Ban, Check, Copy, Link2, LoaderCircle, Plus, Ticket } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { apiClient } from '../../../runtime';
import { dateLabel, messageFor, type SettingsResult } from '../common';
import { InlineConfirm } from '../components/InlineConfirm';
import { SettingsCard } from '../components/SettingsCard';
import { useInlineConfirm } from '../components/useInlineConfirm';
import { caption, field, input, primaryButton, quietButton, securityRow, useIconScale } from '../styles';
import { adminPath, badgeTones, toIsoUtc, type InviteCode, type InviteStatus } from './adminTypes';
import { useAdminList } from './useAdminList';

const statusTone: Record<InviteStatus, keyof typeof badgeTones> = { active: 'ok', exhausted: 'warn', expired: 'muted', revoked: 'danger' };

export function InvitesCard({ notify }: { notify: SettingsResult }) {
  const { t } = useI18n();
  const iconScale = useIconScale();
  const confirm = useInlineConfirm();
  const { items, status, error, setItems, retry } = useAdminList<InviteCode>('/invites');
  const [maxUses, setMaxUses] = useState('1');
  const [expiresAt, setExpiresAt] = useState('');
  const [note, setNote] = useState('');
  const [busyId, setBusyId] = useState('');
  const [copied, setCopied] = useState('');
  const [copyFailed, setCopyFailed] = useState(false);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(''), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusyId('create');
    try {
      const invite = await apiClient.request<InviteCode>(`${adminPath}/invites`, {
        method: 'POST',
        json: { note: note.trim() || null, max_uses: Math.max(1, Number.parseInt(maxUses, 10) || 1), expires_at: toIsoUtc(expiresAt) },
      });
      setItems((current) => [invite, ...current]);
      setNote('');
      setExpiresAt('');
      setMaxUses('1');
      notify(t('settings.admin.invites.created'));
    } catch (reason) {
      notify(t('settings.admin.invites.createError', { message: messageFor(reason) }));
    } finally {
      setBusyId('');
    }
  }

  async function revoke(invite: InviteCode) {
    setBusyId(invite.id);
    setRowError(null);
    try {
      const updated = await apiClient.request<InviteCode>(`${adminPath}/invites/${encodeURIComponent(invite.id)}/revoke`, { method: 'POST' });
      setItems((current) => current.map((item) => (item.id === invite.id ? updated : item)));
      confirm.cancel();
      notify(t('settings.admin.invites.revoked'));
    } catch (reason) {
      const message = t('settings.admin.invites.revokeError', { message: messageFor(reason) });
      setRowError({ id: invite.id, message });
      notify(message);
    } finally {
      setBusyId('');
    }
  }

  async function copy(key: string, text: string, notice: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setCopyFailed(false);
      notify(notice);
    } catch {
      setCopyFailed(true);
    }
  }

  return (
    <>
      <SettingsCard id='admin-invite-create-heading' title={t('settings.admin.invites.title')} icon={Ticket}>
        <form className='grid gap-2.5' onSubmit={(event) => void create(event)}>
          <div className='grid gap-2.5 sm:grid-cols-2'>
            <label className={field}><span>{t('settings.admin.invites.maxUses')}</span>
              <input className={input} type='number' min={1} step={1} required value={maxUses} onChange={(event) => setMaxUses(event.target.value)} />
            </label>
            <label className={field}><span>{t('settings.admin.invites.expiresAt')}</span>
              <input className={input} type='datetime-local' value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
            </label>
          </div>
          <label className={field}><span>{t('settings.admin.invites.note')}</span>
            <input className={input} maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
          <button className={primaryButton} type='submit' disabled={busyId === 'create'}>
            {busyId === 'create' ? <LoaderCircle className='animate-spin' size={15 * iconScale} /> : <Plus size={15 * iconScale} />}{t('settings.admin.invites.create')}
          </button>
        </form>
        {status === 'error' && (
          <div className='flex flex-wrap items-center gap-2'>
            <p className={caption} role='alert'>{t('settings.admin.loadError', { message: error })}</p>
            <button type='button' className={quietButton} onClick={retry}>{t('settings.security.retry')}</button>
          </div>
        )}
        {status === 'ready' && !items.length && <p className={caption}>{t('settings.admin.invites.empty')}</p>}
        {copyFailed && <p className='text-xs text-[color:var(--priority-high)]' role='alert'>{t('settings.admin.invites.copyFailed')}</p>}
        {status === 'ready' && items.length > 0 && (
          <ul>
            {items.map((invite) => {
              const confirming = confirm.pendingId === invite.id;
              const busy = busyId === invite.id;
              return (
                <li key={invite.id} className={`${securityRow} flex-wrap`} data-invite={invite.code}>
                  <span className='grid min-w-0 flex-1 gap-1'>
                    <span className='flex flex-wrap items-center gap-1.5'>
                      <code className='select-all font-mono text-13 font-medium text-[color:var(--text-primary)]'>{invite.code}</code>
                      <span className={badgeTones[statusTone[invite.status]]}>{t(`settings.admin.invites.status.${invite.status}`)}</span>
                    </span>
                    <span className={`flex flex-wrap items-center gap-x-2 ${caption}`}>
                      <span>{t('settings.admin.invites.usage', { used: invite.used_count, max: invite.max_uses })}</span>
                      <span>{invite.expires_at ? dateLabel(invite.expires_at) : t('settings.admin.invites.noExpiry')}</span>
                      {invite.note && <span className='wrap-anywhere'>{invite.note}</span>}
                    </span>
                  </span>
                  {!confirming && (
                    <span className='flex flex-wrap gap-1.5'>
                      <button type='button' className={quietButton} onClick={() => void copy(`${invite.id}:code`, invite.code, t('settings.admin.invites.copied'))}>
                        {copied === `${invite.id}:code` ? <Check size={14 * iconScale} /> : <Copy size={14 * iconScale} />}
                        {copied === `${invite.id}:code` ? t('settings.admin.invites.copied') : t('settings.admin.invites.copyCode')}
                      </button>
                      <button type='button' className={quietButton}
                        onClick={() => void copy(`${invite.id}:link`, `${window.location.origin}/?invite=${encodeURIComponent(invite.code)}`, t('settings.admin.invites.linkCopied'))}>
                        {copied === `${invite.id}:link` ? <Check size={14 * iconScale} /> : <Link2 size={14 * iconScale} />}
                        {copied === `${invite.id}:link` ? t('settings.admin.invites.copied') : t('settings.admin.invites.copyLink')}
                      </button>
                      <button type='button' className={quietButton} disabled={invite.status === 'revoked' || busy}
                        aria-label={t('settings.admin.invites.revokeNamed', { code: invite.code })} title={t('settings.admin.invites.revoke')}
                        onClick={() => { setRowError(null); confirm.ask(invite.id); }}>
                        <Ban size={14 * iconScale} />{t('settings.admin.invites.revoke')}
                      </button>
                    </span>
                  )}
                  {confirming && (
                    <InlineConfirm message={t('settings.admin.invites.revokeWarning')} confirmLabel={t('settings.admin.invites.confirmRevoke')}
                      busyLabel={t('settings.admin.invites.revoking')} busy={busy} onConfirm={() => void revoke(invite)} onCancel={confirm.cancel} />
                  )}
                  {rowError?.id === invite.id && <p className='w-full text-xs text-[color:var(--priority-high)]' role='alert'>{rowError.message}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </SettingsCard>
    </>
  );
}
