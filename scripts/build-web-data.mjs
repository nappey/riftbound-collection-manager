// Snapshot Riftbound card + price data for the GitHub Pages deck builder.
//
// The web build can't fetch Riot's card gallery or tcgcsv itself (neither
// sends CORS headers, and tcgcsv rejects browser user agents), so the Pages
// workflow runs this in Node first and ships the result as static JSON next to
// the page. It reuses the app's own loader (src/games/riftboundData.js), so the
// web page sees exactly the cards — domain fixes included — the app does.
//
//   node scripts/build-web-data.mjs <outDir>     (default: dist-web/data)
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadCardData, loadPrices } from '../src/games/riftboundData.js';

const outDir = path.resolve(process.argv[2] ?? 'dist-web/data');
const TCGCSV_BASE = 'https://tcgcsv.com/tcgplayer/89';
const RIOT_BASE = 'https://playriftbound.com';

// tcgcsv asks automated clients to identify themselves; every request from
// this script carries a plain client name.
const nativeFetch = globalThis.fetch;
globalThis.fetch = (url, opts = {}) => nativeFetch(url, {
  ...opts,
  headers: { 'User-Agent': 'RiftboundDeckBuilder-pages', ...(opts.headers ?? {}) },
});

const started = Date.now();
const cards = await loadCardData({ tcgcsvBase: TCGCSV_BASE, riotBase: RIOT_BASE });
if (cards.length < 500) throw new Error(`Only ${cards.length} cards loaded — refusing to publish a partial snapshot`);
const prices = await loadPrices(TCGCSV_BASE).catch((e) => {
  console.warn('prices unavailable:', e?.message ?? e);
  return {};
});

await mkdir(outDir, { recursive: true });
const meta = { builtAt: new Date().toISOString(), cards: cards.length, prices: Object.keys(prices).length };
await writeFile(path.join(outDir, 'cards.json'), JSON.stringify(cards));
await writeFile(path.join(outDir, 'prices.json'), JSON.stringify(prices));
await writeFile(path.join(outDir, 'meta.json'), JSON.stringify(meta));
console.log(`Wrote ${meta.cards} cards, ${meta.prices} prices to ${outDir} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
