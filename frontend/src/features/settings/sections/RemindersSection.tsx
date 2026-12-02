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

const reminderStyleOptions = [
  { value: 'card', label: '桌面卡片' },
  { value: 'toast', label: '系统通知' },
] as const;

function StatusPill({ on }: { on: boolean | undefined }) {
  const label = on === undefined ? '未知' : on ? '已开启' : '未开启';
  const tone = on ? 'bg-[#2DBE60]/12 text-[#1F9D4D] dark:text-[#4ADE80]' : 'bg-[#F5A623]/15 text-[#B7791F] dark:text-[#FBBF24]';
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-11 font-medium ${on === undefined ? 'bg-[color:var(--border-hairline)] text-[color:var(--text-secondary)]' : tone}`}>{label}</span>;
}

function KeepAliveBlock({ notify, keepAlive }: { notify: SettingsResult; keepAlive: KeepAliveApi }) {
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
    { key: 'notify', label: '通知权限', on: status.notificationGranted, action: '去开启',
      run: () => void act('notify', 'requestAndroidNotificationPermission', '当前版本暂不支持申请通知权限。') },
    { key: 'battery', label: '忽略电池优化（防止后台被杀）', on: status.batteryIgnored, action: '一键放行',
      run: () => void act('battery', 'requestAndroidBatteryOptimization', '当前版本暂不支持电池优化放行。') },
    { key: 'alarm', label: '精确闹钟与提醒', on: status.exactAlarmGranted, action: '去开启',
      run: () => void act('alarm', 'requestAndroidExactAlarmPermission', '当前版本暂不支持申请精确闹钟权限。') },
    { key: 'autostart', label: brand ? `手机自启动管理（${brand}）` : '手机自启动管理', hint: '厂商系统需手动允许自启动与后台运行', on: undefined, action: '去设置',
      run: () => void act('autostart', 'openAndroidAutoStartSettings', '当前版本暂不支持打开自启动设置。') },
  ];

  return (
    <SettingsCard id='keepalive-heading' title='后台保活' icon={Activity}>
      <p className={caption}>确保任务提醒在锁屏和后台时也能准时响起。</p>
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
    notify(granted ? '任务通知已启用。' : '任务通知权限未开启。');
  }

  return (
    <>
      {!env.isDesktop && env.notifySupported && (
        <SettingsCard id='reminders-notify-heading' title='任务通知' icon={Bell}>
          <div className='flex flex-wrap gap-2'>
            <button type='button' className={quietButton} disabled={busy} onClick={() => void run(enableNotifications)}>启用任务通知</button>
          </div>
        </SettingsCard>
      )}
      {env.isDesktop && (
        <SettingsCard id='reminders-style-heading' title='提醒样式' icon={Monitor}>
          <div className={field}><span>提醒样式</span>
            <CustomSelect ariaLabel='提醒样式' value={preferences.reminderStyle ?? 'card'} options={reminderStyleOptions} disabled={busy}
              onChange={(style) => void run(async () => {
                await updatePreferences({ reminderStyle: style });
                notify(style === 'card' ? '已切换为桌面卡片提醒。' : '已切换为系统通知提醒。');
              })} />
          </div>
          {preferences.reminderStyle === 'toast' && <p className={caption}>系统通知被关闭或权限缺失时，可能收不到提醒。</p>}
          {diagnostic && (
            <p role='alert' className='text-12 text-[color:var(--priority-high)]'>自绘提醒窗口不可用：{diagnostic.reason}</p>
          )}
        </SettingsCard>
      )}
      {env.isAndroid && <KeepAliveBlock notify={notify} keepAlive={keepAlive} />}
    </>
  );
}
