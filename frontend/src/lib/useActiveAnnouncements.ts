import { useEffect, useState } from 'react';
import { isDemoMode } from '../demo/demoMode';
import { apiClient } from '../runtime';
import { isAnnouncementList, type Announcement } from './announcements';

/** Public active notices for the signed-in shell. Failures are silent: a notice must never break the app. */
export function useActiveAnnouncements(): Announcement[] {
  const [items, setItems] = useState<Announcement[]>([]);
  useEffect(() => {
    if (isDemoMode()) return undefined;
    const request = new AbortController();
    void apiClient.request<unknown>('/api/v1/announcements/active', { auth: false, cache: 'no-store', signal: request.signal }).then((value) => {
      if (!request.signal.aborted && isAnnouncementList(value)) setItems(value);
    }).catch(() => undefined);
    return () => request.abort();
  }, []);
  return items;
}
