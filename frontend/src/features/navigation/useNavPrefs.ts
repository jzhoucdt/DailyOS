import { useEffect, useMemo } from 'react';
import { usePreferences } from '../../runtime';
import { defaultNavPrefs, normalizeNavPrefs, readLocalNavPrefs, writeLocalNavPrefs, type NavPrefs } from './navPrefs';

/** Synced preferences win; the localStorage mirror gives a synchronous value before they load. */
export function useNavPrefs(): NavPrefs {
  const { homePage, navOrder, navPinned } = usePreferences();
  const synced = homePage !== undefined || navOrder !== undefined || navPinned !== undefined;
  const prefs = useMemo(
    () => synced ? normalizeNavPrefs({ homePage, navOrder, navPinned }) : readLocalNavPrefs() ?? defaultNavPrefs,
    [synced, homePage, navOrder, navPinned],
  );
  useEffect(() => { if (synced) writeLocalNavPrefs(prefs); }, [synced, prefs]);
  return prefs;
}
