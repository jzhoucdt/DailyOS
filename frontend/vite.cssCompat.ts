import cascadeLayers from '@csstools/postcss-cascade-layers';
import postcss from 'postcss';
import type { Plugin } from 'vite';
import { legacyCssFallbacks } from './vite.cssFallbacks.ts';

/**
 * Post-processes the FINAL emitted CSS bundles (after @tailwindcss/vite and Vite's minifier):
 * unwraps @layer (Chrome < 99 drops every @layer block) and adds fallbacks for color-mix(),
 * `in oklab` interpolation and individual transform properties (Chrome < 111 / 104).
 * Register it before any plugin that hashes or lists the bundle.
 */
export function legacyCssCompat(): Plugin {
  const processor = postcss([cascadeLayers(), legacyCssFallbacks()]);
  return {
    name: 'dailyos-legacy-css-compat',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        for (const [file, output] of Object.entries(bundle)) {
          if (output.type !== 'asset' || !file.endsWith('.css')) continue;
          const source = typeof output.source === 'string' ? output.source : Buffer.from(output.source).toString('utf8');
          const result = await processor.process(source, { from: undefined });
          for (const warning of result.warnings()) this.warn(`${file}: ${warning.toString()}`);
          output.source = result.css;
        }
      },
    },
  };
}
