import { isDemoMode } from '../../demo/demoMode';
import { t } from '../../i18n';
import { Bell, CalendarDays, Database, Info, KeyRound, LayoutList, Monitor, ShieldCheck, Smartphone, Sun, UserRound, type LucideIcon } from 'lucide-react';

export type SectionId =
  | 'profile' | 'sessions' | 'tokens' | 'admin'
  | 'appearance' | 'navigation' | 'calendarSync' | 'dataManagement'
  | 'reminders' | 'local'
  | 'about';

export type SectionGroup = 'account' | 'preferences' | 'device' | 'about';

export interface SettingsEnv {
  isDesktop: boolean;
  isAndroid: boolean;
  notifySupported: boolean;
  /** True only for a signed-in administrator outside demo mode; gates the Admin section. */
  isAdmin?: boolean;
}

export interface SectionMeta {
  id: SectionId;
  title: string;
  caption: string;
  group: SectionGroup;
  icon: LucideIcon;
  visible: (env: SettingsEnv) => boolean;
}

export const GROUP_ORDER: SectionGroup[] = ['account', 'preferences', 'device', 'about'];
export const GROUP_LABELS: Record<SectionGroup, string> = {
  get account() { return t('settings.groups.account'); },
  get preferences() { return t('settings.groups.preferences'); },
  get device() { return t('settings.groups.device'); },
  get about() { return t('settings.groups.about'); },
};

const everywhere = () => true;

export const SECTIONS: SectionMeta[] = [
  { id: 'profile', get title() { return t('settings.sections.profile'); }, get caption() { return t('settings.sections.profileCaption'); }, group: 'account', icon: UserRound, visible: everywhere },
  { id: 'sessions', get title() { return t('settings.sections.sessions'); }, get caption() { return t('settings.sections.sessionsCaption'); }, group: 'account', icon: Monitor, visible: everywhere },
  { id: 'tokens', get title() { return t('settings.sections.tokens'); }, get caption() { return t('settings.sections.tokensCaption'); }, group: 'account', icon: KeyRound, visible: everywhere },
  { id: 'admin', get title() { return t('settings.sections.admin'); }, get caption() { return t('settings.sections.adminCaption'); }, group: 'account', icon: ShieldCheck, visible: (env) => env.isAdmin === true },
  { id: 'appearance', get title() { return t('settings.sections.appearance'); }, get caption() { return t('settings.sections.appearanceCaption'); }, group: 'preferences', icon: Sun, visible: everywhere },
  { id: 'navigation', get title() { return t('settings.sections.navigation'); }, get caption() { return t('settings.sections.navigationCaption'); }, group: 'preferences', icon: LayoutList, visible: everywhere },
  { id: 'calendarSync', get title() { return t('settings.sections.calendarSync'); }, get caption() { return t('settings.sections.calendarSyncCaption'); }, group: 'preferences', icon: CalendarDays, visible: everywhere },
  { id: 'dataManagement', get title() { return t('settings.sections.dataManagement'); }, get caption() { return t('settings.sections.dataManagementCaption'); }, group: 'preferences', icon: Database, visible: () => !isDemoMode() },
  {
    id: 'reminders', get title() { return t('settings.sections.reminders'); }, get caption() { return t('settings.sections.remindersCaption'); }, group: 'device', icon: Bell,
    visible: (env) => (!env.isDesktop && env.notifySupported) || env.isDesktop,
  },
  {
    id: 'local', get title() { return t('settings.sections.local'); }, get caption() { return t('settings.sections.localCaption'); }, group: 'device', icon: Smartphone,
    visible: (env) => env.isDesktop,
  },
  { id: 'about', get title() { return t('settings.sections.about'); }, get caption() { return t('settings.sections.aboutCaption'); }, group: 'about', icon: Info, visible: everywhere },
];

export function getSectionMeta(id: SectionId): SectionMeta {
  return SECTIONS.find((section) => section.id === id) ?? SECTIONS[0]!;
}
