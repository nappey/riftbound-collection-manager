import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { rename } from 'node:fs/promises';
import path from 'node:path';
import baseConfig from './vite.config.js';
import textScale from './vite.textScale.js';
import offline from './vite.offline.js';

// Standalone deck builder for GitHub Pages: deckbuilder.html → dist-web/.
// The card/price snapshot (scripts/build-web-data.mjs) is written into
// dist-web/data/ by the Pages workflow after this build.
//   npm run dev:web    — local dev (uses the same Riot/tcgcsv proxies as the app)
//   npm run build:web  — production build
const OUT = 'dist-web';

export default defineConfig({
  plugins: [
    textScale(),
    react(),
    offline(),
    // Pages serves index.html at the site root; Vite names the page after its source.
    {
      name: 'deckbuilder-as-index',
      apply: 'build',
      async closeBundle() {
        await rename(path.resolve(OUT, 'deckbuilder.html'), path.resolve(OUT, 'index.html'));
      },
    },
  ],
  base: './',
  server: { ...baseConfig.server, open: '/deckbuilder.html' },
  build: {
    outDir: OUT,
    emptyOutDir: true,
    rollupOptions: { input: path.resolve('deckbuilder.html') },
  },
});
