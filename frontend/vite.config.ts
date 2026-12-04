import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { cloudflareAnalytics } from './vite.analytics.ts';
import { demoHtmlMeta } from './vite.demoMeta.ts';
import { legacyCssCompat } from './vite.cssCompat.ts';
import { inlineThemeBoot } from './vite.themeBoot.ts';

function offlineShell(): Plugin {
  const publicAssets = ['manifest.webmanifest', 'icons/dailyos-192.png', 'icons/dailyos-512.png'];

  return {
    name: 'dailyos-offline-shell',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const files = Object.keys(bundle).filter((file) => !file.endsWith('.map'));
        const worker = readFileSync(new URL('./src/service-worker.js', import.meta.url), 'utf8');
        const hash = createHash('sha256').update(worker);
        for (const file of files.sort()) {
          const output = bundle[file]!;
          hash.update(file).update(output.type === 'asset' ? output.source : output.code);
        }
        for (const file of publicAssets) {
          hash.update(readFileSync(new URL(`./public/${file}`, import.meta.url)));
        }

        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `const revision = ${JSON.stringify(hash.digest('hex').slice(0, 16))};\n`
            + `const buildFiles = ${JSON.stringify([...files, ...publicAssets])};\n${worker}`,
        });
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), inlineThemeBoot(), demoHtmlMeta(), cloudflareAnalytics(), legacyCssCompat(), offlineShell()],
  build: {
    target: ['es2020', 'chrome83'],
    cssTarget: 'chrome83',
  },
  test: { environment: 'jsdom' },
});