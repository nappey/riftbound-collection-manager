import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import textScale from './vite.textScale.js'

export default defineConfig({
  plugins: [textScale(), react()],
  // Relative paths so Electron can load dist/index.html from file://
  base: './',
  server: {
    proxy: {
      // Browser-only dev fallback — Electron uses direct URL + CORS header injection
      '/tcgcsv': {
        target: 'https://tcgcsv.com',
        changeOrigin: true,
        // tcgcsv blocks browser User-Agents; identify the app instead
        headers: { 'User-Agent': 'RiftboundCollectionManager-dev' },
        rewrite: (path) => path.replace(/^\/tcgcsv/, ''),
      },
      // Riot's Riftbound card gallery — Riftbound's card source
      '/riot': {
        target: 'https://playriftbound.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/riot/, ''),
      },
    },
  },
})
