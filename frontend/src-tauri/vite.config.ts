import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { legacyCssCompat } from '../vite.cssCompat.ts';
import { inlineThemeBoot } from '../vite.themeBoot.ts';

const frontendRoot = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss(), inlineThemeBoot(), legacyCssCompat()],
  root: resolve(frontendRoot, 'src-tauri'),
  publicDir: resolve(frontendRoot, 'public'),
  base: './',
  server: { host: '127.0.0.1', port: 1420, strictPort: true },
  clearScreen: false,
  build: {
    outDir: resolve(frontendRoot, 'dist-tauri'),
    emptyOutDir: true,
    target: ['es2020', 'chrome83'],
    cssTarget: 'chrome83',
    rollupOptions: {
      input: {
        desktop: resolve(frontendRoot, 'src-tauri/desktop.html'),
        widget: resolve(frontendRoot, 'src-tauri/widget.html'),
        reminder: resolve(frontendRoot, 'src-tauri/reminder.html'),
      },
    },
  },
});
