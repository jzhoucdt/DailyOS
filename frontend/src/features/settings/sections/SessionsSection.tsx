import { useI18n } from '../../../i18n';
import { Globe, LogOut, Monitor, Smartphone, Terminal, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { dateLabel, messageFor, type SettingsResult } from '../common';
import { InlineConfirm } from '../components/InlineConfirm';
import { SettingsCard } from '../components/SettingsCard';
import { useInlineConfirm } from '../components/useInlineConfirm';
import { caption, dangerButton, quietButton, securityRow, subtleIcon, useIconScale } from '../styles';
import { getDeviceKind, getSessionDeviceType, type DeviceKind, type SessionDeviceType } from '../security/deviceKind';
import type { SecurityData } from '../security/useSecurityData';
import { apiClient } from '../../../runtime';

const kindIcon: Record<DeviceKind, LucideIcon> = { phone: Smartphone, desktop: Monitor, browser: Globe, generic: Monitor };
const deviceIcon: Record<SessionDeviceType, LucideIcon> = { pc: Monitor, web: Globe, android: Smartphone, cli: Terminal };
const otherSessions = 'revoke-others';

function Skeleton() {
  const { t } = useI18n();
  return (
    <div className='grid gap-2' aria-busy='true' aria-label={t('settings.sessions.loading')}>
      {[0, 1].map((key) => <div key={key} className='h-12 animate-pulse rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)]' />)}
    </div>
  );
}

/** The backend session list has no explicit `current` field; the current row is matched by comparing its id with the JWT `sid` claim from apiClient.getSessionId(). No name/time guessing. */
export function SessionsSection({ data, notify }: { data: SecurityData; notify: SettingsResult }) {
  const { t } = useI18n();
  const { sessions, sessionsStatus, setSessions, revokeOtherSessions, retrySessions } = data;
  const iconScale = useIconScale();
  const confirm = useInlineConfirm();
  const currentSessionId = apiClient.getSessionId();
  const hasOtherSessions = currentSessionId && sessions.some(({ id }) => id !== currentSessionId);
  const [busyId, setBusyId] = useState('');
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  async function kick(id: string) {
    setBusyId(id);
    setRowError(null);
    try {
      await apiClient.revokeSession(id);
      setSessions((current) => current.filter((entry) => entry.id !== id));
      confirm.cancel();
      notify(t('settings.sessions.removed'));
    } catch (error) {
      const message = t('settings.sessions.removeError', { message: messageFor(error) });
      setRowError({ id, message });
      notify(message);
    } finally {
      setBusyId('');
    }
  }

  async function kickOthers() {
    setBusyId(otherSessions);
    setRowError(null);
    try {
      const count = await revokeOtherSessions();
      confirm.cancel();
      notify(t('settings.sessions.revokedOthers', { count }));
    } catch (error) {
      const message = t('settings.sessions.revokeOthersError', { message: messageFor(error) });
      setRowError({ id: otherSessions, message });
      notify(message);
    } finally {
      setBusyId('');
    }
  }

  return (
    <SettingsCard id='sessions-heading'>
      {sessionsStatus === 'error' && (
        <div className='flex flex-wrap items-center gap-2'>
          <p className={caption} role='alert'>{t('settings.security.partialFailure')}</p>
          <button type='button' className={quietButton} onClick={retrySessions}>{t('settings.security.retry')}</button>
        </div>
      )}
      {sessionsStatus === 'loading' && <Skeleton />}
      {sessionsStatus === 'ready' && hasOtherSessions && (
        <div>
          {confirm.pendingId === otherSessions ? (
            <InlineConfirm message={t('settings.sessions.revokeOthersPrompt')} confirmLabel={t('settings.sessions.confirmRevokeOthers')}
              busyLabel={t('settings.sessions.revokingOthers')} busy={busyId === otherSessions}
              onConfirm={() => void kickOthers()} onCancel={confirm.cancel} />
          ) : (
            <button type='button' className={dangerButton} disabled={Boolean(busyId)}
              onClick={() => { setRowError(null); confirm.ask(otherSessions); }}>
              <LogOut size={14 * iconScale} aria-hidden />{t('settings.sessions.revokeOthers')}
            </button>
          )}
          {rowError?.id === otherSessions && <p className='mt-2 text-xs text-[color:var(--priority-high)]' role='alert'>{rowError.message}</p>}
        </div>
      )}
      {sessionsStatus === 'ready' && (sessions.length ? (
        <ul>
          {sessions.map((session) => {
            const deviceType = getSessionDeviceType(session.device_name, session.platform);
            const Icon = deviceType ? deviceIcon[deviceType] : kindIcon[getDeviceKind(session.platform)];
            const confirming = confirm.pendingId === session.id;
            const busy = busyId === session.id;
            const current = Boolean(currentSessionId) && session.id === currentSessionId;
            return (
              <li key={session.id} className={`${securityRow} flex-wrap`}>
                <span className={subtleIcon}><Icon size={15 * iconScale} aria-hidden /></span>
                <span className='grid min-w-0 flex-1 gap-0.5'>
                  <span className='flex min-w-0 flex-wrap items-center gap-1.5'>
                    <strong className='truncate text-13 font-medium text-[color:var(--text-primary)]'>{session.device_name || session.platform}</strong>
                    {deviceType && <span className='shrink-0 rounded-md border border-[color:var(--border-hairline)] px-1.5 py-0.5 text-11 font-medium text-[color:var(--text-secondary)]'>{t(`settings.sessions.deviceType.${deviceType}`)}</span>}
                    {current && <span className='shrink-0 rounded-md bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] px-1.5 py-0.5 text-11 font-medium text-[color:var(--accent)]'>{t('settings.sessions.current')}</span>}
                  </span>
                  <small className={caption} title={session.last_active_at}>{t('settings.sessions.lastActive', { date: dateLabel(session.last_active_at) })}</small>
                </span>
                {!confirming && (!isDemoMode() || !current) && (
                  <button type='button' className={`${dangerButton} shrink-0`} disabled={Boolean(busyId)} onClick={() => { setRowError(null); confirm.ask(session.id); }}>
                    <LogOut size={14 * iconScale} aria-hidden />{t('settings.sessions.remove')}
                  </button>
                )}
                {confirming && (
                  <InlineConfirm message={current ? t('settings.sessions.removeCurrent') : t('settings.sessions.removeOther')} confirmLabel={t('settings.sessions.confirmRemove')} busyLabel={t('settings.sessions.removing')} busy={busy}
                    onConfirm={() => void kick(session.id)} onCancel={confirm.cancel} />
                )}
                {rowError?.id === session.id && <p className='w-full text-xs text-[color:var(--priority-high)]' role='alert'>{rowError.message}</p>}
              </li>
            );
          })}
        </ul>
      ) : <p className={caption}>{t('settings.sessions.empty')}</p>)}
    </SettingsCard>
  );
}
import { isDemoMode } from '../../../demo/demoMode';
