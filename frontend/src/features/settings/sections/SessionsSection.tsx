import { Globe, LogOut, Monitor, Smartphone, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { dateLabel, messageFor, type SettingsResult } from '../common';
import { InlineConfirm } from '../components/InlineConfirm';
import { SettingsCard } from '../components/SettingsCard';
import { useInlineConfirm } from '../components/useInlineConfirm';
import { caption, dangerButton, quietButton, securityRow, subtleIcon, useIconScale } from '../styles';
import { getDeviceKind, type DeviceKind } from '../security/deviceKind';
import type { SecurityData } from '../security/useSecurityData';
import { apiClient } from '../../../runtime';

const kindIcon: Record<DeviceKind, LucideIcon> = { phone: Smartphone, desktop: Monitor, browser: Globe, generic: Monitor };

function Skeleton() {
  return (
    <div className='grid gap-2' aria-busy='true' aria-label='正在读取设备'>
      {[0, 1].map((key) => <div key={key} className='h-12 animate-pulse rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)]' />)}
    </div>
  );
}

/** The backend session list has no explicit `current` field; the current row is matched by comparing its id with the JWT `sid` claim from apiClient.getSessionId(). No name/time guessing. */
export function SessionsSection({ data, notify }: { data: SecurityData; notify: SettingsResult }) {
  const { sessions, sessionsStatus, setSessions, retrySessions } = data;
  const iconScale = useIconScale();
  const confirm = useInlineConfirm();
  const currentSessionId = apiClient.getSessionId();
  const [busyId, setBusyId] = useState('');
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  async function kick(id: string) {
    setBusyId(id);
    setRowError(null);
    try {
      await apiClient.revokeSession(id);
      setSessions((current) => current.filter((entry) => entry.id !== id));
      confirm.cancel();
      notify('设备会话已移除。');
    } catch (error) {
      const message = `移除会话失败：${messageFor(error)}`;
      setRowError({ id, message });
      notify(message);
    } finally {
      setBusyId('');
    }
  }

  return (
    <SettingsCard id='sessions-heading'>
      {sessionsStatus === 'error' && (
        <div className='flex flex-wrap items-center gap-2'>
          <p className={caption} role='alert'>部分登录安全信息暂时无法读取。</p>
          <button type='button' className={quietButton} onClick={retrySessions}>重试</button>
        </div>
      )}
      {sessionsStatus === 'loading' && <Skeleton />}
      {sessionsStatus === 'ready' && (sessions.length ? (
        <ul>
          {sessions.map((session) => {
            const Icon = kindIcon[getDeviceKind(session.platform)];
            const confirming = confirm.pendingId === session.id;
            const busy = busyId === session.id;
            const current = Boolean(currentSessionId) && session.id === currentSessionId;
            return (
              <li key={session.id} className={`${securityRow} flex-wrap`}>
                <span className={subtleIcon}><Icon size={15 * iconScale} aria-hidden /></span>
                <span className='grid min-w-0 flex-1 gap-0.5'>
                  <span className='flex min-w-0 items-center gap-1.5'>
                    <strong className='truncate text-13 font-medium text-[color:var(--text-primary)]'>{session.device_name || session.platform}</strong>
                    {current && <span className='shrink-0 rounded-md bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] px-1.5 py-0.5 text-11 font-medium text-[color:var(--accent)]'>当前设备</span>}
                  </span>
                  <small className={caption} title={session.last_active_at}>最近活动 {dateLabel(session.last_active_at)}</small>
                </span>
                {!confirming && (
                  <button type='button' className={`${dangerButton} shrink-0`} disabled={busy} onClick={() => { setRowError(null); confirm.ask(session.id); }}>
                    <LogOut size={14 * iconScale} aria-hidden />移除
                  </button>
                )}
                {confirming && (
                  <InlineConfirm message={current ? '这是当前设备，移除后将退出当前登录' : '移除此设备？该设备将需要重新登录'} confirmLabel='确认移除' busyLabel='移除中…' busy={busy}
                    onConfirm={() => void kick(session.id)} onCancel={confirm.cancel} />
                )}
                {rowError?.id === session.id && <p className='w-full text-xs text-[color:var(--priority-high)]' role='alert'>{rowError.message}</p>}
              </li>
            );
          })}
        </ul>
      ) : <p className={caption}>暂时没有可显示的设备会话</p>)}
    </SettingsCard>
  );
}
