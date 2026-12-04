import { useEffect, useState } from 'react';
import { isDemoMode } from '../../../demo/demoMode';
import { apiClient } from '../../../runtime';

export interface AuthUser {
  id: string;
  phone: string | null;
  nickname: string | null;
  username: string | null;
  email: string | null;
  is_admin: boolean;
  is_active: boolean;
}

/** The signed-in account as the server sees it. Demo mode never asks: the demo user is not an admin. */
export function useCurrentUser(): AuthUser | undefined {
  const [user, setUser] = useState<AuthUser>();
  useEffect(() => {
    if (isDemoMode()) return undefined;
    const request = new AbortController();
    void apiClient.request<AuthUser>('/api/v1/auth/me', { signal: request.signal }).then((value) => {
      if (!request.signal.aborted && value && typeof value === 'object') setUser(value);
    }).catch(() => undefined);
    return () => request.abort();
  }, []);
  return user;
}
