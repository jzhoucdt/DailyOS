import { fetch as nativeFetch } from '@tauri-apps/plugin-http';
import { apiClient } from '../src/lib/apiClient';
import { requestTimeoutMs, withRequestTimeout } from '../src/lib/requestTimeout';

const originalFetch = globalThis.fetch.bind(globalThis);

globalThis.fetch = (input, init) => {
  const requestUrl = input instanceof Request ? input.url : String(input);
  const url = new URL(requestUrl, globalThis.location.href);
  const configured = apiClient.getConfiguredBaseUrl();
  const nativeApiRequest = configured && url.origin === new URL(configured).origin &&
    (/^\/api\//.test(url.pathname) || /^\/files\//.test(url.pathname));
  if (!nativeApiRequest) return originalFetch(input, init);
  const callerSignal = init?.signal === undefined && input instanceof Request ? input.signal : init?.signal;
  return withRequestTimeout(callerSignal, (signal) =>
    nativeFetch(input, { ...init, signal, connectTimeout: requestTimeoutMs }));
};
