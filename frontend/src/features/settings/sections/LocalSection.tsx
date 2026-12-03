import { useI18n } from '../../../i18n';
import { Monitor } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getDesktopWidget, getLaunchAtLogin, setLaunchAtLogin, setWidgetOpacity, toggleDesktopWidget } from '../../../native/tauriBridge';
import { messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { Toggle } from '../components/Toggle';
import type { SettingsEnv } from '../sections';
import { field } from '../styles';

export function LocalSection({ env, notify }: { env: SettingsEnv; notify: SettingsResult }) {
  const { t } = useI18n();
  const desktop = env.isDesktop;
  const [widget, setWidget] = useState({ visible: false, opacity: 0.86 });
  const [launchAtLogin, setLaunchAtLoginState] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (desktop) void getDesktopWidget().then((value) => { if (value) setWidget(value); })
      .catch((error: unknown) => notify(messageFor(error)));
    if (desktop) void getLaunchAtLogin().then((value) => { if (value !== undefined) setLaunchAtLoginState(value); })
      .catch((error: unknown) => notify(messageFor(error)));
  }, [desktop, notify]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); }
    catch (error) { notify(messageFor(error)); }
    finally { setBusy(false); }
  }
  return (
    <>
      {desktop && (
        <SettingsCard id='local-widget-heading' title={t('settings.local.widget')} icon={Monitor}>
          <Toggle label={t('settings.local.widget')} checked={widget.visible} disabled={busy}
            onChange={() => void run(async () => {
              const visible = await toggleDesktopWidget();
              if (visible !== undefined) setWidget((current) => ({ ...current, visible }));
            })} />
          <label className={field}><span>{t('settings.local.widgetOpacity')}</span>
            <div className='flex items-center gap-2'><input className='morandi-slider h-5 min-w-0 flex-1' type='range' min='0.35' max='1' step='0.01' value={widget.opacity}
              onChange={(event) => {
                const opacity = Number(event.currentTarget.value);
                setWidget((current) => ({ ...current, opacity }));
                void setWidgetOpacity(opacity).catch((error: unknown) => notify(messageFor(error)));
              }} /><output className='tabular-nums text-[color:var(--accent)]'>{Math.round(widget.opacity * 100)}%</output></div>
          </label>
        </SettingsCard>
      )}
      {desktop && (
        <SettingsCard id='local-launch-heading' title={t('settings.local.startup')}>
          <Toggle label={t('settings.local.launchAtLogin')} checked={launchAtLogin} disabled={busy}
            onChange={(enabled) => void run(async () => { await setLaunchAtLogin(enabled); setLaunchAtLoginState(enabled); })} />
        </SettingsCard>
      )}
    </>
  );
}
