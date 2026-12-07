import { apiClient } from '../../runtime';

export interface LoginResult {
  access_token: string;
  refresh_token: string;
  user: { id: string };
}

export class AuthCredentialsError extends Error {}

export function storeAuthSession(result: LoginResult, server?: string) {
  if (!result?.access_token || !result.refresh_token) throw new AuthCredentialsError();
  if (server) apiClient.setBaseUrl(server);
  apiClient.setTokens({ accessToken: result.access_token, refreshToken: result.refresh_token, userId: result.user?.id });
}
