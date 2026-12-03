import { useI18n } from '../../../i18n';
import { Activity, Bell, Monitor } from 'lucide-react';
import { useSyncExternalStore, useState } from 'react';
import { getReminderDiagnostic, subscribeReminderDiagnostic } from '../../../native/reminderDiagnostics';
import { requestAndroidNotificationPermission } from '../../../native/androidBridge';
import { requestWebTaskReminderPermission } from '../../../native/webNotifications';
import { updatePreferences, usePreferences } from '../../../runtime';
import { messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import type { SettingsEnv } from '../sections';
import { caption, field, quietButton, securityRow } from '../styles';
import { CustomSelect } from '../../../components/ui/CustomSelect';
import { bridgeFn, brandName, type KeepAliveApi } from './keepAlive';

const reminderStyles = [
  { value: 'card', labelKey: 'settings.reminders.desktopCard' },
  { value: 'toast', labelKey: 'settings.reminders.systemNotification' },
] as const;

function StatusPill({ on }: { on: boolean | undefined }) {
  const { t } = useI18n();
  const label = on === undefined ? t('settings.reminders.unknown') : on ? t('settings.reminders.on') : t('settings.reminders.off');
  const tone = on ? 'bg-[#2DBE60]/12 text-[#1F9D4D] dark:text-[#4ADE80]' : 'bg-[#F5A623]/15 text-[#B7791F] dark:text-[#FBBF24]';
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-11 font-medium ${on === undefined ? 'bg-[color:var(--border-hairline)] text-[color:var(--text-secondary)]' : tone}`}>{label}</span>;
}

function KeepAliveBlock({ notify, keepAlive }: { notify: SettingsResult; keepAlive: KeepAliveApi }) {
  const { t } = useI18n();
  const { status, refresh } = keepAlive;
  const [busy, setBusy] = useState('');

  async function act(key: string, name: string, missing: string) {
    const fn = bridgeFn(name);
    if (!fn) { notify(missing); return; }
    setBusy(key);
    try { await fn(); await refresh(); }
    catch (error) { notify(messageFor(error)); }
    finally { setBusy(''); }
  }

  const brand = brandName(status.autoStartManufacturer ?? status.manufacturer);
  const rows: { key: string; label: string; hint?: string; on: boolean | undefined; action: string; run: () => void }[] = [
    { key: 'notify', label: t('settings.reminders.notificationPermission'), on: status.notificationGranted, action: t('settings.reminders.enable'),
      run: () => void act('notify', 'requestAndroidNotificationPermission', t('settings.reminders.notificationUnsupported')) },
    { key: 'battery', label: t('settings.reminders.ignoreBatteryOptimization'), on: status.batteryIgnored, action: t('settings.reminders.allow'),
      run: () => void act('battery', 'requestAndroidBatteryOptimization', t('settings.reminders.batteryUnsupported')) },
    { key: 'alarm', label: t('settings.reminders.exactAlarm'), on: status.exactAlarmGranted, action: t('settings.reminders.enable'),
      run: () => void act('alarm', 'requestAndroidExactAlarmPermission', t('settings.reminders.alarmUnsupported')) },
    { key: 'autostart', label: brand ? t('settings.reminders.autoStartBrand', { brand }) : t('settings.reminders.autoStart'), hint: t('settings.reminders.autoStartHint'), on: undefined, action: t('settings.reminders.openSettings'),
      run: () => void act('autostart', 'openAndroidAutoStartSettings', t('settings.reminders.autoStartUnsupported')) },
  ];

  return (
    <SettingsCard id='keepalive-heading' title={t('settings.reminders.keepAlive')} icon={Activity}>
      <p className={caption}>{t('settings.reminders.keepAliveDescription')}</p>
      <ul className='grid'>
        {rows.map((row) => <li key={row.key} className={securityRow}>
          <span className='grid min-w-0 flex-1 gap-0.5'>
            <strong className='text-13 font-medium text-[color:var(--text-primary)]'>{row.label}</strong>
            {row.hint && <small className={caption}>{row.hint}</small>}
          </span>
          {row.key !== 'autostart' && <StatusPill on={row.on} />}
          <button type='button' className={`${quietButton} shrink-0`} disabled={busy === row.key || row.on === true && row.key !== 'autostart'} onClick={row.run}>{row.action}</button>
        </li>)}
      </ul>
    </SettingsCard>
  );
}

export function RemindersSection({ env, notify, keepAlive }: { env: SettingsEnv; notify: SettingsResult; keepAlive: KeepAliveApi }) {
  const { t } = useI18n();
  const preferences = usePreferences();
  const [busy, setBusy] = useState(false);
  const diagnostic = useSyncExternalStore(subscribeReminderDiagnostic, getReminderDiagnostic);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); }
    catch (error) { notify(messageFor(error)); }
    finally { setBusy(false); }
  }
  async function enableNotifications() {
    const granted = env.isAndroid ? await requestAndroidNotificationPermission()
      : await requestWebTaskReminderPermission() === 'granted';
    notify(granted ? t('settings.reminders.noticesEnabled') : t('settings.reminders.noticesNotEnabled'));
  }

  return (
    <>
      {!env.isDesktop && env.notifySupported && (
        <SettingsCard id='reminders-notify-heading' title={t('settings.reminders.taskNotices')} icon={Bell}>
          <div className='flex flex-wrap gap-2'>
            <button type='button' className={quietButton} disabled={busy} onClick={() => void run(enableNotifications)}>{t('settings.reminders.enableTaskNotices')}</button>
          </div>
        </SettingsCard>
      )}
      {env.isDesktop && (
        <SettingsCard id='reminders-style-heading' title={t('settings.reminders.style')} icon={Monitor}>
          <div className={field}><span>{t('settings.reminders.style')}</span>
            <CustomSelect ariaLabel={t('settings.reminders.style')} value={preferences.reminderStyle ?? 'card'} options={reminderStyles.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))} disabled={busy}
              onChange={(style) => void run(async () => {
                await updatePreferences({ reminderStyle: style });
                notify(style === 'card' ? t('settings.reminders.cardSelected') : t('settings.reminders.toastSelected'));
              })} />
          </div>
          {preferences.reminderStyle === 'toast' && <p className={caption}>{t('settings.reminders.toastPermission')}</p>}
          {diagnostic && (
            <p role='alert' className='text-12 text-[color:var(--priority-high)]'>{t('settings.reminders.cardUnavailable', { reason: diagnostic.reason })}</p>
          )}
        </SettingsCard>
      )}
      {env.isAndroid && <KeepAliveBlock notify={notify} keepAlive={keepAlive} />}
    </>
  );
}
