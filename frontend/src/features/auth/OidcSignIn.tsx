import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n';
import { apiClient } from '../../runtime';

interface AuthProviders {
  oidc: { enabled: boolean; display_name: string };
}

export function OidcSignIn({ server, inviteCode, disabled }: { server: string; inviteCode?: string; disabled: boolean }) {
  const { t } = useI18n();
  const [provider, setProvider] = useState<{ server: string; name: string }>();

  useEffect(() => {
    const controller = new AbortController();
    void apiClient.request<AuthProviders>('/api/v1/auth/providers', {
      auth: false, cache: 'no-store', signal: controller.signal,
    }).then((providers) => {
      if (!controller.signal.aborted) {
        setProvider(providers?.oidc?.enabled === true ? { server, name: providers.oidc.display_name } : undefined);
      }
    }).catch(() => { /* Sign-in methods remain available when discovery fails. */ });
    return () => controller.abort();
  }, [server]);

  if (provider?.server !== server) return null;
  const url = apiClient.resolveUrl('/api/v1/auth/oidc/login');
  if (inviteCode?.trim()) url.searchParams.set('invite', inviteCode.trim());

  return <div className="border-t border-[color:var(--border-hairline)] pt-3">
    <a className="flex h-10 items-center justify-center rounded-xl border border-[color:var(--border-hairline)] px-3 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] aria-disabled:opacity-40"
      href={disabled ? undefined : url.href} aria-disabled={disabled || undefined}>
      {t('auth.oidcSignIn', { display_name: provider.name })}
    </a>
  </div>;
}
