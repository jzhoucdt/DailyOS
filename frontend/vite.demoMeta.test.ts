// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildZhIndexHtml, DEMO_DEFAULT_LOCALE_SCRIPT } from './vite.demoMeta';

describe('demo entry HTML', () => {
  it('flips the injected default locale to zh-CN without duplicating the script', () => {
    const enHtml = `<!doctype html><html lang="en"><head><script>${DEMO_DEFAULT_LOCALE_SCRIPT}</script><title>DailyOS</title></head><body></body></html>`;
    const zhHtml = buildZhIndexHtml(enHtml);
    expect(zhHtml).toContain("<script>window.__DAILYOS_DEMO_DEFAULT_LOCALE__='zh-CN';</script>");
    expect(zhHtml).not.toContain("'en-US'");
    expect(zhHtml.match(/__DAILYOS_DEMO_DEFAULT_LOCALE__/g)).toHaveLength(1);
    expect(zhHtml).toContain('<html lang="zh-Hans"');
  });
});
