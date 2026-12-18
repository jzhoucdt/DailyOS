import type { SettingsResult } from '../common';
import { getSectionMeta, type SectionId, type SettingsEnv } from '../sections';
import type { SecurityData } from '../security/useSecurityData';
import type { AuthUser } from '../admin/useCurrentUser';
import { AboutSection } from '../sections/AboutSection';
import { AdminSection } from '../sections/AdminSection';
import { AppearanceSection } from '../sections/AppearanceSection';
import { CalendarSyncSection } from '../sections/CalendarSyncSection';
import { DataManagementSection } from '../sections/DataManagementSection';
import type { KeepAliveApi } from '../sections/keepAlive';
import { LocalSection } from '../sections/LocalSection';
import { NavigationSection } from '../sections/NavigationSection';
import { ProfileSection } from '../sections/ProfileSection';
import { RemindersSection } from '../sections/RemindersSection';
import { SessionsSection } from '../sections/SessionsSection';
import { TokensSection } from '../sections/TokensSection';
import { SettingsDetailHeader } from './SettingsDetailHeader';

export interface DetailProps {
  id: SectionId;
  env: SettingsEnv;
  isWide: boolean;
  notify: SettingsResult;
  security: SecurityData;
  keepAlive: KeepAliveApi;
  currentUser?: AuthUser;
  avatarUrl: string;
  avatarCustom: boolean;
  onChangeAvatar: (file: File) => Promise<void>;
  onBack: () => void;
  onUpdateFound: (version: string | null) => void;
}

function renderSection(props: DetailProps) {
  const { id, env, notify, security, keepAlive } = props;
  switch (id) {
    case 'profile': return <ProfileSection notify={notify} avatarUrl={props.avatarUrl} avatarCustom={props.avatarCustom} onChangeAvatar={props.onChangeAvatar} />;
    case 'sessions': return <SessionsSection data={security} notify={notify} />;
    case 'tokens': return <TokensSection data={security} notify={notify} />;
    case 'admin': return env.isAdmin ? <AdminSection notify={notify} currentUser={props.currentUser} /> : null;
    case 'appearance': return <AppearanceSection notify={notify} />;
    case 'navigation': return <NavigationSection notify={notify} />;
    case 'calendarSync': return <CalendarSyncSection notify={notify} />;
    case 'dataManagement': return <DataManagementSection />;
    case 'reminders': return <RemindersSection env={env} notify={notify} keepAlive={keepAlive} />;
    case 'local': return <LocalSection env={env} notify={notify} />;
    case 'about': return <AboutSection notify={notify} onUpdateFound={props.onUpdateFound} />;
    default: return null;
  }
}

/** Keyed by section id so switching sections or leaving the page unmounts the previous one (clears the one-time token). */
export function SettingsDetailPanel(props: DetailProps) {
  const meta = getSectionMeta(props.id);
  return (
    <div className='min-w-0'>
      <SettingsDetailHeader title={meta.title} description={meta.caption} showBack={!props.isWide} onBack={props.onBack} />
      <div className='grid min-w-0 gap-4' key={props.id}>{renderSection(props)}</div>
    </div>
  );
}
