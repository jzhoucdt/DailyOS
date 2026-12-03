import type { LanguagePreference } from '../../i18n/types';

export const languageLabelKeys = {
  system: 'settings.language.system',
  'zh-CN': 'settings.language.zh',
  'en-US': 'settings.language.en',
} as const satisfies Record<LanguagePreference, string>;
