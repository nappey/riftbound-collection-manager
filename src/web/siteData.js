// The published website (Cloudflare Pages build, see vite.site.config.js)
// can't reach Riot's card gallery or tcgcsv from the browser: neither sends
// CORS headers, and tcgcsv rejects browser user agents. The deploy workflow
// runs scripts/build-web-data.mjs to snapshot both as static JSON in data/
// next to the page, and the website reads that instead.
//
// The Electron app fetches the live sources itself, and local dev goes
// through Vite's proxies, so this is only used by a production browser build.
import { augmentRunes } from '../utils/runeArt';
import { uniqueById } from '../utils/dedupeCards';

export const IS_SITE = typeof window !== 'undefined' && !window.__electron__ && import.meta.env.PROD;
export const SITE_DATA = `${import.meta.env.BASE_URL}data/`;
export const SITE_HISTORY_URL = `${SITE_DATA}price-history.json`;

async function fetchJson(file) {
  const res = await fetch(`${SITE_DATA}${file}`, { cache: 'no-cache' });
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) {
    throw new Error(`Couldn't load ${file} (${res.status})`);
  }
  return res.json();
}

/** The card snapshot, shaped like game.api.loadCards' result. */
export async function loadSiteCards(onProgress) {
  onProgress?.(0, 1);
  const cards = augmentRunes(uniqueById(await fetchJson('cards.json')));
  onProgress?.(1, 1);
  return cards;
}

/** The price snapshot, shaped like game.prices.load's result. */
export const loadSitePrices = () => fetchJson('prices.json');

/** { builtAt, cards, prices } — when the snapshot was made. */
export const loadSiteMeta = () => fetchJson('meta.json').catch(() => null);
