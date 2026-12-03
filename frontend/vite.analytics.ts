import type { Plugin } from 'vite';

export function cloudflareAnalytics(): Plugin {
  let token = '';
  return {
    name: 'dailyos-cloudflare-analytics',
    configResolved(config) {
      token = config.env.VITE_CF_ANALYTICS_TOKEN?.trim() ?? '';
    },
    transformIndexHtml() {
      if (!token) return;
      return [{
        tag: 'script',
        attrs: {
          defer: true,
          src: 'https://static.cloudflareinsights.com/beacon.min.js',
          'data-cf-beacon': JSON.stringify({ token }),
        },
        injectTo: 'head',
      }];
    },
  };
}
