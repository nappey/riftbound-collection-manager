// Riftbound card + price loading, kept free of React and Vite-only imports so
// it also runs in Node: scripts/build-web-data.mjs uses it to snapshot the
// data for the GitHub Pages deck builder, where the browser can't reach Riot's
// gallery or tcgcsv directly (no CORS). riftbound.js wraps it for the app.
import { dedupeCards } from '../utils/dedupeCards.js';
import { fetchTcgProducts, augmentCards } from '../utils/tcgAugment.js';
import { fetchRiotCards, enrichFromTcg, fixDomainOutliers } from './riotGallery.js';

const API_BASE = 'https://api.riftcodex.com';
const PAGE_SIZE = 100;

// Promo sets Riot's card gallery doesn't list — the only cards still taken
// from riftcodex. They keep riftcodex's ids: their riftbound_ids aren't unique
// (OPP's Metal promos share one with the base promo).
const RIFTCODEX_SETS = ['OPP', 'PR', 'JDG'];

// Pages through riftcodex's /cards, optionally for one set only.
async function fetchRiftcodex(setId) {
  const q = setId ? `set_id=${setId}&` : '';
  const page = (p) => fetch(`${API_BASE}/cards?${q}size=${PAGE_SIZE}&page=${p}`, { cache: 'no-store' }).then((r) => {
    if (!r.ok) throw new Error(`API error: ${r.status}`);
    return r.json();
  });
  const first = await page(1);
  const rest = await Promise.all(Array.from({ length: Math.max(0, first.pages - 1) }, (_, i) => page(i + 2)));
  return [first, ...rest].flatMap((d) => d.items);
}

// Main-set cards are keyed by riftbound_id ("unl-229*-219"), the same in Riot
// and riftcodex data; saved data from before the switch is migrated via
// riftboundLegacyIds.json.
const keyByRid = (cards) => cards.map((c) => ({ ...c, id: c.riftbound_id }));

// Main sets come from Riot's card gallery (with tcgcsv product ids for
// prices); if the gallery can't be loaded, from riftcodex instead.
async function loadMainSets({ tcgcsvBase, riotBase }) {
  const exclude = new Set(RIFTCODEX_SETS);
  try {
    const cards = await fetchRiotCards(riotBase, exclude);
    if (!cards.length) throw new Error('no cards');
    return fixDomainOutliers(await enrichFromTcg(cards, tcgcsvBase));
  } catch (e) {
    console.warn('[riot] gallery unavailable, using riftcodex:', e?.message ?? e);
    // The API re-ingests some sets (currently Vendetta), serving each card
    // several times under different ids — drop the ghosts first.
    const all = dedupeCards(await fetchRiftcodex());
    return keyByRid(all.filter((c) => !exclude.has(c.set?.set_id)));
  }
}

async function loadPromoSets() {
  const lists = await Promise.all(RIFTCODEX_SETS.map((s) => fetchRiftcodex(s).catch(() => [])));
  return dedupeCards(lists.flat());
}

export async function loadCardData({ tcgcsvBase, riotBase }, onProgress) {
  let done = 0;
  const step = () => onProgress?.(++done, 2);
  let [main, promos] = await Promise.all([
    loadMainSets({ tcgcsvBase, riotBase }).finally(step),
    loadPromoSets().finally(step),
  ]);
  try {
    // Swap in the correct Arcane (PR) promo art (riftcodex serves the
    // base art for those).
    const tcg = await fetchTcgProducts(tcgcsvBase);
    promos = augmentCards(promos, tcg);
  } catch { /* tcgcsv unavailable — keep riftcodex's promo art */ }
  return [...main, ...promos];
}

// ── Prices (tcgcsv groups → /prices) ───────────────────────────

// Fallback TCGplayer group IDs (Riftbound = category 89) used only if runtime
// group discovery fails — normally the full set list is fetched from tcgcsv so
// new sets get prices automatically.
const FALLBACK_GROUP_IDS = [24344, 24439, 24502, 24519, 24528, 24552, 24560, 24343];

async function fetchGroupIds(tcgcsvBase) {
  try {
    const res = await fetch(`${tcgcsvBase}/groups`, { cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error(`groups ${r.status}`);
      return r.json();
    });
    const ids = (res.results ?? []).map((g) => g.groupId).filter((id) => id != null);
    if (ids.length) return ids;
  } catch (e) {
    console.warn('[prices] group discovery failed, using fallback list:', e?.message ?? e);
  }
  return FALLBACK_GROUP_IDS;
}

export async function loadPrices(tcgcsvBase) {
  const groupIds = await fetchGroupIds(tcgcsvBase);
  const responses = await Promise.allSettled(
    groupIds.map((gid) =>
      fetch(`${tcgcsvBase}/${gid}/prices`).then((r) => r.json())
    )
  );
  const priceMap = {};
  for (const res of responses) {
    if (res.status !== 'fulfilled') continue;
    for (const price of res.value.results ?? []) {
      if (price.marketPrice == null) continue;
      const id = String(price.productId);
      if (!priceMap[id]) priceMap[id] = { normal: null, foil: null };
      const entry = { market: price.marketPrice, low: price.lowPrice };
      if (price.subTypeName === 'Foil') {
        priceMap[id].foil = entry;
      } else {
        priceMap[id].normal = entry;
      }
    }
  }
  return priceMap;
}
