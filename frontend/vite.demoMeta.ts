import type { HtmlTagDescriptor, Plugin } from 'vite';

const EN_META = {
  lang: 'en',
  title: 'DailyOS — Interactive Live Demo',
  description:
    'Try DailyOS right in your browser — open-source, self-hosted calendar, tasks, habits & focus workspace built AI-native with 38 MCP tools.',
  url: 'https://dailyos-demo.pages.dev/',
  image: 'https://dailyos-demo.pages.dev/og-demo-en.png',
};

const ZH_META = {
  lang: 'zh-Hans',
  title: '日序 DailyOS — 在线交互式演示',
  description:
    '无需注册，在浏览器直接体验日序 DailyOS —— 开源自托管的全平台日程、待办、习惯与专注工作台，原生内置 38 个 MCP 工具。',
  url: 'https://dailyos-demo.pages.dev/zh/',
  image: 'https://dailyos-demo.pages.dev/og-demo-zh.png',
};

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function buildMetaTags(meta: typeof EN_META): HtmlTagDescriptor[] {
  return [
    { tag: 'meta', attrs: { name: 'description', content: meta.description }, injectTo: 'head' },
    { tag: 'meta', attrs: { property: 'og:type', content: 'website' }, injectTo: 'head' },
    { tag: 'meta', attrs: { property: 'og:url', content: meta.url }, injectTo: 'head' },
    { tag: 'meta', attrs: { property: 'og:title', content: meta.title }, injectTo: 'head' },
    { tag: 'meta', attrs: { property: 'og:description', content: meta.description }, injectTo: 'head' },
    { tag: 'meta', attrs: { property: 'og:image', content: meta.image }, injectTo: 'head' },
    { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' }, injectTo: 'head' },
    { tag: 'meta', attrs: { property: 'og:image:height', content: '630' }, injectTo: 'head' },
    { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' }, injectTo: 'head' },
    { tag: 'meta', attrs: { name: 'twitter:title', content: meta.title }, injectTo: 'head' },
    { tag: 'meta', attrs: { name: 'twitter:description', content: meta.description }, injectTo: 'head' },
    { tag: 'meta', attrs: { name: 'twitter:image', content: meta.image }, injectTo: 'head' },
  ];
}

export const DEMO_DEFAULT_LOCALE_SCRIPT = "window.__DAILYOS_DEMO_DEFAULT_LOCALE__='en-US';";

export function buildZhIndexHtml(enHtml: string): string {
  return enHtml
    .replace(/<html\s+lang="[^"]*"/i, `<html lang="${ZH_META.lang}"`)
    .replace(/<title>[^<]*<\/title>/i, `<title>${ZH_META.title}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="description" content="${escapeAttr(ZH_META.description)}">`,
    )
    .replace(
      /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:url" content="${escapeAttr(ZH_META.url)}">`,
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:title" content="${escapeAttr(ZH_META.title)}">`,
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:description" content="${escapeAttr(ZH_META.description)}">`,
    )
    .replace(
      /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:image" content="${escapeAttr(ZH_META.image)}">`,
    )
    .replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:title" content="${escapeAttr(ZH_META.title)}">`,
    )
    .replace(
      /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:description" content="${escapeAttr(ZH_META.description)}">`,
    )
    .replace(
      /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:image" content="${escapeAttr(ZH_META.image)}">`,
    )
    // The English entry already carries the default-locale script; flip it in place instead of adding a second one.
    .replace("__DAILYOS_DEMO_DEFAULT_LOCALE__='en-US'", "__DAILYOS_DEMO_DEFAULT_LOCALE__='zh-CN'");
}

export function demoHtmlMeta(): Plugin {
  let isDemo = false;

  return {
    name: 'dailyos-demo-html-meta',
    configResolved(config) {
      isDemo = config.env.VITE_DEMO_MODE === 'true';
    },
    transformIndexHtml(html) {
      if (!isDemo) return html;

      const updatedHtml = html
        .replace(/<html\s+lang="[^"]*"/i, `<html lang="${EN_META.lang}"`)
        .replace(/<title>[^<]*<\/title>/i, `<title>${EN_META.title}</title>`);

      return {
        html: updatedHtml,
        tags: [
          { tag: 'script', children: DEMO_DEFAULT_LOCALE_SCRIPT, injectTo: 'head-prepend' },
          ...buildMetaTags(EN_META),
        ],
      };
    },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        if (!isDemo) return;
        const indexAsset = bundle['index.html'];
        if (!indexAsset || indexAsset.type !== 'asset') return;
        const enHtml =
          typeof indexAsset.source === 'string'
            ? indexAsset.source
            : new TextDecoder().decode(indexAsset.source);
        this.emitFile({
          type: 'asset',
          fileName: 'zh/index.html',
          source: buildZhIndexHtml(enHtml),
        });
      },
    },
  };
}
