import { useCallback, useEffect, useState } from 'react';
import { APP_VERSION } from './appUpdater';
import { apiClient } from './apiClient';
import { runVersionCheck, type VersionCheckResult } from './versionCheck';

const request = (path: string) => apiClient.request<unknown>(path, { auth: false, cache: 'no-store' });

const sessionChecks: Partial<Record<'full' | 'server', Promise<VersionCheckResult>>> = {};

/** Automatic checks share one promise per session (and the 24h localStorage cache); `force` bypasses both. */
export function checkVersions(force = false, serverOnly = false): Promise<VersionCheckResult> {
  const mode = serverOnly ? 'server' : 'full';
  if (force || !sessionChecks[mode]) sessionChecks[mode] = runVersionCheck({ client: APP_VERSION, request, force, serverOnly });
  return sessionChecks[mode]!;
}

export function useVersionCheck(auto = true, serverOnly = false) {
  const [result, setResult] = useState<VersionCheckResult | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!auto) return;
    let cancelled = false;
    void checkVersions(false, serverOnly).then((next) => { if (!cancelled) setResult(next); });
    return () => { cancelled = true; };
  }, [auto, serverOnly]);

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      const next = await checkVersions(true, serverOnly);
      setResult(next);
      return next;
    } finally {
      setChecking(false);
    }
  }, [serverOnly]);

  return { result, checking, refresh };
}
