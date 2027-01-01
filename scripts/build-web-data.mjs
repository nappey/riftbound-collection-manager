// Snapshot Riftbound card + price data for the GitHub Pages deck builder.
//
// The web build can't fetch Riot's card gallery or tcgcsv itself (neither
// sends CORS headers, and tcgcsv rejects browser user agents), so the Pages
// workflow runs this in Node first and ships the result as static JSON next to
// the page. It reuses the app's own loader (src/games/riftboundData.js), so the
// web page sees exactly the cards — domain fixes included — the app does.
//
//   node scripts/build-web-data.mjs <outDir>     (default: dist-web/data)
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadCardData, loadPrices } from '../src/games/riftboundData.js';
import { addDay, validHistory } from '../src/utils/priceHistory.js';
import { embedIndex } from '../src/utils/deckEmbed.js';
import { eventQueries } from './event-queries.mjs';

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

// Promo sets come from riftcodex, which the loader treats as best-effort (a
// failed set just comes back empty). If any are missing here, say why, then
// fall back to the committed copy in scripts/web-data/promo-fallback.json so
// the published deck builder never silently loses ~150 promo cards.
const PROMO_SETS = ['OPP', 'PR', 'JDG'];
const FALLBACK = new URL('./web-data/promo-fallback.json', import.meta.url);

async function probeRiftcodex(setId) {
  try {
    const res = await fetch(`https://api.riftcodex.com/cards?set_id=${setId}&size=1&page=1`);
    const body = (await res.text()).slice(0, 160).replace(/\s+/g, ' ');
    return `HTTP ${res.status} ${body}`;
  } catch (e) {
    return `${e?.message ?? e}${e?.cause?.message ? ` (${e.cause.message})` : ''}`;
  }
}

async function withPromoFallback(cards) {
  const present = new Set(cards.map((c) => c.set?.set_id));
  const missing = PROMO_SETS.filter((s) => !present.has(s));
  if (!missing.length) return cards;
  for (const s of missing) console.log(`::warning::riftcodex returned no ${s} cards — ${await probeRiftcodex(s)}`);
  const saved = JSON.parse(await readFile(FALLBACK, 'utf8')).filter((c) => missing.includes(c.set?.set_id));
  console.log(`::warning::Using ${saved.length} committed fallback promo cards for ${missing.join(', ')}`);
  return [...cards, ...saved];
}

// Price history lives only in the published site: each run downloads the last
// one, adds today, and publishes it again. The first run starts from the
// committed seed (weekly prices from tcgcsv's archive). Any other failure stops
// the build, because publishing without the file would lose the days in it.
const HISTORY_URL = process.env.PRICE_HISTORY_URL
  ?? 'https://nappey.github.io/riftbound-collection-manager/deckbuilder/data/price-history.json';
const SEED = new URL('./web-data/price-history-seed.json', import.meta.url);
async function lastHistory() {
  let why = '';
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise((r) => setTimeout(r, 3000 * i));
    try {
      const res = await fetch(`${HISTORY_URL}?t=${Date.now()}`, { cache: 'no-store' });
      if (res.status === 404) return JSON.parse(await readFile(SEED, 'utf8'));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const h = await res.json();
      if (!validHistory(h)) throw new Error('unreadable file');
      return h;
    } catch (e) { why = e?.message ?? String(e); }
  }
  throw new Error(`Couldn't read the published price history (${why}) — not publishing without it`);
}

const started = Date.now();
const cards = await withPromoFallback(await loadCardData({ tcgcsvBase: TCGCSV_BASE, riotBase: RIOT_BASE }));
if (cards.length < 500) throw new Error(`Only ${cards.length} cards loaded — refusing to publish a partial snapshot`);
const bySet = {};
for (const c of cards) bySet[c.set?.set_id ?? '?'] = (bySet[c.set?.set_id ?? '?'] ?? 0) + 1;
console.log('Cards by set:', JSON.stringify(bySet));
const history = await lastHistory();
const prices = await loadPrices(TCGCSV_BASE).catch((e) => {
  console.warn('prices unavailable:', e?.message ?? e);
  return {};
});

await mkdir(outDir, { recursive: true });
const meta = { builtAt: new Date().toISOString(), cards: cards.length, prices: Object.keys(prices).length };
await writeFile(path.join(outDir, 'cards.json'), JSON.stringify(cards));
// What functions/deck.js needs for a link's Discord preview.
await writeFile(path.join(outDir, 'embed.json'), JSON.stringify(embedIndex(cards)));
await writeFile(path.join(outDir, 'prices.json'), JSON.stringify(prices));
const today = new Date().toISOString().slice(0, 10);
await writeFile(path.join(outDir, 'price-history.json'), JSON.stringify(Object.keys(prices).length ? addDay(history, today, prices) : history));
// Set Entry re-keys counts saved under riftcodex's ids with this.
await writeFile(path.join(outDir, 'legacy-ids.json'), await readFile(new URL('../src/games/riftboundLegacyIds.json', import.meta.url)));
await writeFile(path.join(outDir, 'event-queries.json'), JSON.stringify(await eventQueries()));
await writeFile(path.join(outDir, 'meta.json'), JSON.stringify(meta));
console.log(`Wrote ${meta.cards} cards, ${meta.prices} prices to ${outDir} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
