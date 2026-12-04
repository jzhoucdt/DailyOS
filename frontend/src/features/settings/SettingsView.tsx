import { useI18n } from '../../i18n';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { isAndroidCapacitor } from '../../native/androidBridge';
import { isTauri } from '../../native/tauriBridge';
import { webTaskReminderPermission } from '../../native/webNotifications';
import { refreshProfile } from '../../runtime';
import { SettingFeedback } from './components/SettingFeedback';
import { SettingsBackButton } from './components/SettingsDetailHeader';
import { SettingsDetailPanel } from './components/SettingsDetailPanel';
import { SettingsList } from './components/SettingsList';
import { SettingsMenu } from './components/SettingsMenu';
import { SlideIn } from './components/SlideIn';
import { getVisibleSections, groupSections } from './nav/settingsNav';
import { useSettingsNav, type SettingsNavigation } from './nav/useSettingsNav';
import { isDemoMode } from '../../demo/demoMode';
import { useCurrentUser } from './admin/useCurrentUser';
import { useSecurityData } from './security/useSecurityData';
import { useKeepAliveStatus } from './sections/keepAlive';
import type { SettingsEnv } from './sections';
import { useSummaries } from './summary/useSummaries';

export function SettingsView({ avatarUrl, avatarCustom, onChangeAvatar, navigation }: {
  avatarUrl: string;
  avatarCustom: boolean;
  onChangeAvatar: (file: File) => Promise<void>;
  navigation?: SettingsNavigation;
}) {
  const { t } = useI18n();
  const [feedback, setFeedback] = useState<string>();
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const closeFeedback = useCallback(() => setFeedback(undefined), []);
  const isAndroid = isAndroidCapacitor();
  const isDesktop = isTauri();
  const notifySupported = isAndroid || webTaskReminderPermission() !== 'unsupported';
  const currentUser = useCurrentUser();
  const isAdmin = !isDemoMode() && currentUser?.is_admin === true;
  const env = useMemo<SettingsEnv>(() => ({ isDesktop, isAndroid, notifySupported, isAdmin }), [isDesktop, isAndroid, notifySupported, isAdmin]);
  const visible = useMemo(() => getVisibleSections(env), [env]);
  const groups = groupSections(visible);
  const ids = useMemo(() => visible.map((section) => section.id), [visible]);

  const nav = useSettingsNav(visible, navigation);
  const security = useSecurityData();
  const keepAlive = useKeepAliveStatus(isAndroid, setFeedback);
  const summaries = useSummaries(ids, env, security, keepAlive.status, updateVersion);
  useEffect(() => { void refreshProfile().catch(() => undefined); }, []);

  const detail = nav.selected && (
    <SettingsDetailPanel id={nav.selected} env={env} isWide={nav.isWide} notify={setFeedback} security={security} keepAlive={keepAlive} currentUser={currentUser}
      avatarUrl={avatarUrl} avatarCustom={avatarCustom} onChangeAvatar={onChangeAvatar}
      onBack={nav.back} onUpdateFound={setUpdateVersion} />
  );
  const title = (
    <header className='mb-5 flex shrink-0 items-center gap-1'>
      {!nav.isWide && navigation?.backToPrevious && <SettingsBackButton label={t('app.nav.back')} onBack={navigation.backToPrevious} />}
      <h1 className='text-22 font-semibold tracking-tight text-[color:var(--text-primary)]'>{t('settings.title')}</h1>
    </header>
  );
  const wide = nav.isWide && nav.selected;

  return (
    <div className={`@container w-full min-w-0 animate-fade-in ${wide ? 'h-full min-h-0 flex flex-col px-4 pt-5 md:px-6 xl:px-8' : 'px-4 pt-5 pb-5 md:px-6 xl:px-8'}`}>
      <div className={`mx-auto max-w-5xl w-full ${wide ? 'flex-1 min-h-0 flex flex-col' : ''}`}>
        <SettingFeedback value={feedback} onClose={closeFeedback} />
        {wide ? (
          <>
            {title}
            <div className='grid flex-1 min-h-0 gap-6 grid-cols-[calc(240px*var(--ui-scale))_minmax(0,1fr)]'>
              <SettingsMenu groups={groups} selected={nav.selected!} summaries={summaries} onSelect={nav.open} />
              <div className='min-w-0 min-h-0 max-w-2xl overflow-y-auto overscroll-contain pb-5'>{detail}</div>
            </div>
          </>
        ) : nav.selected ? <SlideIn key={nav.selected}>{detail}</SlideIn> : (
          <>{title}<SettingsList groups={groups} summaries={summaries} onOpen={nav.open} /></>
        )}
      </div>
    </div>
  );
}
