import { useEffect, useState } from 'react';
import type { MessageKey } from '../../i18n';
import { ApiClient } from '../../lib/apiClient';
import { getAuthDevice, getClientId } from '../../lib/authDevice';
import { apiClient } from '../../runtime';
import { storeAuthSession, type LoginResult } from './authSession';

const callbackErrors = new Map<string, MessageKey>([
  ['signup_closed', 'auth.signupDisabled'],
  ['invite_required', 'auth.oidcInviteRequired'],
  ['invite_invalid', 'auth.oidcInviteInvalid'],
  ['account_disabled', 'auth.oidcAccountDisabled'],
  ['setup_required', 'auth.oidcSetupRequired'],
]);

export function useOidcCallback() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<MessageKey>();

  useEffect(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('oidc_code');
    const errorCode = url.searchParams.get('oidc_error');
    if (code === null && errorCode === null) return;

    // Consume the URL before starting the request so a repeated effect cannot redeem it again.
    url.searchParams.delete('oidc_code');
    url.searchParams.delete('oidc_error');
    window.history.replaceState(window.history.state, '', url);

    if (errorCode !== null || !code) {
      setError(callbackErrors.get(errorCode ?? '') ?? 'auth.oidcFailed');
      return;
    }

    const sameServer = apiClient.resolveUrl('').href === `${url.origin}/`;
    const exchangeClient = sameServer ? apiClient : new ApiClient({ baseUrl: url.origin });
    setPending(true);
    void exchangeClient.request<LoginResult>('/api/v1/auth/oidc/exchange', {
      method: 'POST', auth: false, cache: 'no-store', credentials: 'same-origin',
      json: { code, ...getAuthDevice(), client_id: getClientId() },
    }).then((result) => storeAuthSession(result, sameServer ? undefined : url.origin))
      .catch(() => setError('auth.oidcFailed'))
      .finally(() => setPending(false));
  }, []);

  return { pending, error };
}
