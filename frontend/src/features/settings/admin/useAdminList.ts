import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../../../runtime';
import { messageFor } from '../common';
import type { LoadStatus } from '../security/useSecurityData';
import { adminPath } from './adminTypes';

/** Loads one admin list (bare JSON array) and exposes it for optimistic local updates. */
export function useAdminList<T>(endpoint: string) {
  const [items, setItems] = useState<T[]>([]);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setStatus('loading');
    void apiClient.request<T[]>(`${adminPath}${endpoint}`, { signal: controller.signal }).then((value) => {
      if (controller.signal.aborted) return;
      setItems(Array.isArray(value) ? value : []);
      setStatus('ready');
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      setError(messageFor(reason));
      setStatus('error');
    });
  }, [endpoint]);

  useEffect(() => {
    load();
    return () => active.current?.abort();
  }, [load]);

  return { items, status, error, setItems, retry: load };
}
