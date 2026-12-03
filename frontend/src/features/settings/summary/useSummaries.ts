import { useI18n } from '../../../i18n';
import { useMemo } from 'react';
import { APP_VERSION } from '../../../lib/appUpdater';
import { webTaskReminderPermission } from '../../../native/webNotifications';
import { useEntities, usePreferences, useUserId } from '../../../runtime';
import { useAppearanceStore } from '../../../theme/appearanceStore';
import { homeOptions } from '../../navigation/navPrefs';
import { useNavPrefs } from '../../navigation/useNavPrefs';
import type { SectionId, SettingsEnv } from '../sections';
import type { KeepAliveStatus } from '../sections/keepAlive';
import type { SecurityData } from '../security/useSecurityData';
import { countActiveTokens, getSummaries, type SectionSummary } from './getSectionSummary';

/** Reads state the page already holds; never issues a request of its own. */
export function useSummaries(ids: readonly SectionId[], env: SettingsEnv, security: SecurityData, keepAlive: KeepAliveStatus, updateVersion: string | null) {
  const { preference: language, locale } = useI18n();
  const userId = useUserId();
  const profile = useEntities('userProfile').find((entry) => entry.id === userId);
  const preferences = usePreferences();
  const theme = useAppearanceStore((state) => state.theme);
  const nav = useNavPrefs();
  const permission = env.isAndroid || env.isDesktop ? undefined : webTaskReminderPermission();
  const homeLabel = homeOptions.find((option) => option.id === nav.homePage)?.label ?? '';

  return useMemo<Partial<Record<SectionId, SectionSummary>>>(() => getSummaries(ids, {
    env,
    profileName: profile?.nickname ?? undefined,
    sessions: { status: security.sessionsStatus, count: security.sessions.length },
    tokens: { status: security.tokensStatus, count: countActiveTokens(security.tokens) },
    theme,
    language,
    locale,
    pomodoroMin: preferences.defaultPomodoroMin,
    homeLabel,
    pinnedCount: nav.pinned.length,
    reminderStyle: preferences.reminderStyle,
    webPermission: permission,
    keepAlive,
    appVersion: APP_VERSION,
    updateVersion,
  }), [ids, env, profile?.nickname, security.sessionsStatus, security.sessions, security.tokensStatus, security.tokens, theme, language, locale,
    preferences.defaultPomodoroMin, preferences.reminderStyle, homeLabel, nav.pinned.length, permission, keepAlive, updateVersion]);
}
