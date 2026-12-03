import { createServer } from 'vite';
import { afterEach, expect, it, vi } from 'vitest';
import { cloudflareAnalytics } from '../../vite.analytics';

const beacon = 'https://static.cloudflareinsights.com/beacon.min.js';

afterEach(() => vi.unstubAllEnvs());

async function transformIndex(token?: string): Promise<Document> {
  vi.stubEnv('VITE_CF_ANALYTICS_TOKEN', token);
  const server = await createServer({
    configFile: false,
    envDir: false,
    publicDir: false,
    plugins: [cloudflareAnalytics()],
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const html = await server.transformIndexHtml('/index.html', '<html><head></head><body></body></html>');
    return new DOMParser().parseFromString(html, 'text/html');
  } finally {
    await server.close();
  }
}

it('adds the deferred beacon to the head with a JSON and HTML safe token', async () => {
  const token = `a'"&<script id="unexpected">`;
  const html = await transformIndex(token);
  const script = html.head.querySelector(`script[src="${beacon}"]`);
  expect(script?.hasAttribute('defer')).toBe(true);
  expect(script?.getAttribute('data-cf-beacon')).toBe(JSON.stringify({ token }));
  expect(html.querySelector('#unexpected')).toBeNull();
});

it.each([undefined, '', '   '])('omits the beacon for %j', async (token) => {
  const html = await transformIndex(token);
  expect(html.querySelector(`script[src="${beacon}"]`)).toBeNull();
});
