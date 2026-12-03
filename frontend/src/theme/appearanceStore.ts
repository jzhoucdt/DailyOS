import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { demoLocalKey } from '../demo/demoMode';
import type { UserPreferences } from '../types/domain';

export const appearanceStorageKey = demoLocalKey('dailyos-appearance');

export type AppearancePreferences = Pick<UserPreferences, 'theme' | 'sleepModeEnabled'>;

interface AppearanceStore extends AppearancePreferences {
  applyAppearancePreferences: (preferences: Partial<AppearancePreferences>) => void;
}

export const useAppearanceStore = create<AppearanceStore>()(
  persist(
    (set) => ({
      theme: 'system',
      sleepModeEnabled: false,
      applyAppearancePreferences: (preferences) => set(preferences),
    }),
    {
      name: appearanceStorageKey,
      partialize: ({ theme, sleepModeEnabled }) => ({ theme, sleepModeEnabled }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<AppearancePreferences> | undefined;
        const theme = saved?.theme;

        return {
          ...current,
          theme: theme === 'light' || theme === 'dark' || theme === 'system' ? theme : current.theme,
          sleepModeEnabled: typeof saved?.sleepModeEnabled === 'boolean'
            ? saved.sleepModeEnabled
            : current.sleepModeEnabled,
        };
      },
    },
  ),
);
