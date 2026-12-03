import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../../../runtime';

export const authPath = '/api/v1/auth';

export interface ServerSession {
  id: string;
  device_name: string;
  platform: string;
  created_at: string;
  last_active_at: string;
  last_ip: string | null;
  expires_at: string;
}

export interface Pat {
  id: string;
  key_prefix: string;
  name: string;
  scopes: string[];
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}

export interface CreatedPat extends Pat {
  token: string;
}

export type LoadStatus = 'loading' | 'ready' | 'error';

export interface SecurityData {
  sessions: ServerSession[];
  tokens: Pat[];
  sessionsStatus: LoadStatus;
  tokensStatus: LoadStatus;
  setSessions: (update: (current: ServerSession[]) => ServerSession[]) => void;
  setTokens: (update: (current: Pat[]) => Pat[]) => void;
  revokeOtherSessions: () => Promise<number>;
  retrySessions: () => void;
  retryTokens: () => void;
}

function useSecurityList<T>(endpoint: 'sessions' | 'pats') {
  const [items, setItems] = useState<T[]>([]);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const activeRequest = useRef<AbortController>(null);

  const load = useCallback(() => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setStatus('loading');
    void apiClient.request<T[]>(`${authPath}/${endpoint}`, { signal: controller.signal }).then((value) => {
      if (controller.signal.aborted) return;
      setItems(value);
      setStatus('ready');
    }).catch(() => {
      if (!controller.signal.aborted) setStatus('error');
    });
  }, [endpoint]);

  useEffect(() => {
    load();
    return () => activeRequest.current?.abort();
  }, [load]);

  return [items, status, setItems, load] as const;
}

export function useSecurityData(): SecurityData {
  const [sessions, sessionsStatus, setSessions, retrySessions] = useSecurityList<ServerSession>('sessions');
  const [tokens, tokensStatus, setTokens, retryTokens] = useSecurityList<Pat>('pats');
  const revokeOtherSessions = useCallback(async () => {
    const { revoked_count } = await apiClient.revokeOtherSessions();
    retrySessions();
    return revoked_count;
  }, [retrySessions]);

  return { sessions, tokens, sessionsStatus, tokensStatus, setSessions, setTokens, revokeOtherSessions, retrySessions, retryTokens };
}
