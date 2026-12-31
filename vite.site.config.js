import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import baseConfig from './vite.config.js';
import textScale from './vite.textScale.js';
import offline from './vite.offline.js';

// The full app as a website (Cloudflare Pages): index.html → dist-site/.
// The card/price snapshot (scripts/build-web-data.mjs) goes in dist-site/data/,
// which src/web/siteData.js reads in place of the live sources.
//   npm run dev:site    — local dev (live sources through the Vite proxies)
//   npm run build:site  — production build
//   npm run data:site   — write the snapshot into dist-site/data
export default defineConfig({
  plugins: [textScale(), react(), offline({ manifest: 'manifest.webmanifest' })],
  base: './',
  server: baseConfig.server,
  build: {
    outDir: 'dist-site',
    emptyOutDir: true,
  },
});
