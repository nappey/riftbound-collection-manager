// Riftbound card + price loading, kept free of React and Vite-only imports so
// it also runs in Node: scripts/build-web-data.mjs uses it to snapshot the
// data for the GitHub Pages deck builder, where the browser can't reach Riot's
// gallery or tcgcsv directly (no CORS). riftbound.js wraps it for the app.
import { dedupeCards, uniqueById } from '../utils/dedupeCards.js';
import { fetchTcgProducts, augmentCards } from '../utils/tcgAugment.js';
import { fetchRiotCards, enrichFromTcg, fixDomainOutliers } from './riotGallery.js';
import * as rules from './riftboundRules.js';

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
  try {
    return uniqueById(await addMissingPrintings([...main, ...promos], tcgcsvBase));
  } catch (e) {
    console.warn('[runes] tcgcsv rune printings unavailable:', e?.message ?? e);
    return uniqueById([...main, ...promos]);
  }
}

// ── Rune printings from TCGplayer ──────────────────────────────

// Riot's gallery lists only a few rune printings per set (Origins, Vendetta and
// Radiance's base/showcase), and riftcodex adds just the Origins Nexus Night
// promos — but every set reprints all six runes, often three or four ways
// (standard, showcase, Nexus Night / organized-play promos, bundle exclusives).
// TCGplayer lists all of them, so any rune product the data doesn't already
// have (matched by TCGplayer product id) is added as a card. Printings with no
// photo get no image, and the app lets you upload your own art for them.
const DOMAIN_RE = /^(Fury|Calm|Mind|Body|Chaos|Order) Rune\b/;
const extOf = (p, name) => p.extendedData?.find((e) => e.name === name)?.value ?? null;
// tcgcsv names some groups after the product line: "Riftbound x K/DA: …".
const groupLabel = (g) => (g.name ?? '').replace(/^Riftbound\s*(x\s*)?/i, '').replace(/\s+Promotional Cards$/i, ' Promos').trim() || g.abbreviation;

function runeCardFromProduct(p, g) {
  const domain = p.name.match(DOMAIN_RE)[1];
  const number = String(extOf(p, 'Number') ?? '');
  const rarity = extOf(p, 'Rarity') ?? 'Common';
  const setId = String(g.abbreviation ?? g.groupId).toUpperCase();
  const setLabel = groupLabel(g);
  // "R02c" / "042b/298" → "c"; the letter is what tells a set's printings apart.
  const letter = (number.split('/')[0].match(/\d([a-z])$/i)?.[1] ?? '').toLowerCase();
  const kind = rarity === 'Common' ? 'Variant' : rarity;
  const printingLabel = !letter ? setLabel
    : letter === 'a' ? `${setLabel} · ${kind}`
    : `${setLabel} · ${kind} ${letter.toUpperCase()}`;
  const hasImage = (p.imageCount ?? 1) > 0 && !!p.imageUrl;
  const name = `${domain} Rune`;
  return {
    id: `rune-tcg-${p.productId}`,
    name,
    riftbound_id: `${setId.toLowerCase()}-${number.toLowerCase().replace('/', '-')}`,
    tcgplayer_id: String(p.productId),
    collector_number: parseInt(number.replace(/^\D+/, ''), 10) || null,
    collector_label: number,
    attributes: {},
    classification: { type: 'Rune', supertype: null, rarity, domain: [domain] },
    text: { rich: '', plain: '', flavour: '' },
    set: { set_id: setId, label: setLabel },
    media: {
      image_url: hasImage ? `https://tcgplayer-cdn.tcgplayer.com/product/${p.productId}_in_1000x1000.jpg` : null,
      fallback_image_url: hasImage ? p.imageUrl.replace(/_\d+w\.(jpg|png|webp)$/i, '_400w.$1') : null,
      artist: '',
      accessibility_text: '',
    },
    tags: [],
    orientation: 'portrait',
    metadata: { clean_name: name, alternate_art: !!letter, printing_label: printingLabel, synthetic: true },
    _source: 'tcgcsv',
  };
}

// ── Promo singles from TCGplayer ───────────────────────────────

// riftcodex (the promo source) lags far behind: it has ~130 of TCGplayer's
// ~250 organized-play promos (no Prize Wall Metal legends, Top 8 / Champion
// prizes, newer Nexus Night cards), and the bundle / collaboration groups
// aren't in it at all. Every single in these TCGplayer groups that the data
// doesn't already have (by product id) is added to the matching promo set.
// TCGplayer group abbreviation → our set id (see riftboundRules SETS).
const PROMO_GROUPS = {
  OPP: 'OPP', PR: 'PR', JDG: 'JDG', RWB: 'RWB',
  GRFT: 'GRFT', T12025: 'T1W', 'RXK/DA': 'KDA', SGN: 'SGN',
};
const KNOWN_DOMAINS = new Set(['Fury', 'Calm', 'Mind', 'Body', 'Chaos', 'Order']);
const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

function tcgMedia(p) {
  const hasImage = (p.imageCount ?? 1) > 0 && !!p.imageUrl;
  return {
    image_url: hasImage ? `https://tcgplayer-cdn.tcgplayer.com/product/${p.productId}_in_1000x1000.jpg` : null,
    fallback_image_url: hasImage ? p.imageUrl.replace(/_\d+w\.(jpg|png|webp)$/i, '_400w.$1') : null,
    artist: '',
    accessibility_text: '',
  };
}

// "Ahri, Nine-Tailed Fox (Metal) (Prize Wall)" → base "Ahri, Nine-Tailed Fox",
// tags ["Metal", "Prize Wall"]. Our champions and legends are "Ahri - Nine-…".
function splitName(name) {
  const tags = [...name.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim()).filter(Boolean);
  const base = name.replace(/\s*\(.*$/, '').trim();
  return { base, dashed: base.replace(/^([^,]+),\s+/, '$1 - '), tags };
}

function promoCardFromProduct(p, setId, baseByKey) {
  const number = String(extOf(p, 'Number') ?? '');
  const rarity = extOf(p, 'Rarity') ?? 'Promo';
  const set = rules.SETS.find((s) => s.id === setId);
  const { base, dashed, tags } = splitName(p.name);
  // A promo printing of a card we already have takes that card's gameplay
  // details (domains, cost, text, champion tags) and groups with it.
  const baseCard = baseByKey.get(dashed.toLowerCase()) ?? baseByKey.get(base.toLowerCase()) ?? null;
  const baseName = baseCard ? rules.printingKey(baseCard) : null;
  const displayBase = baseCard ? baseCard.name.replace(rules.VARIANT_SUFFIX, '').trim() : dashed;
  const name = tags.length ? `${displayBase} (${tags.join(') (')})` : displayBase;

  let classification, attributes, text, cardTags, orientation;
  if (baseCard) {
    classification = { ...baseCard.classification, rarity };
    attributes = { ...baseCard.attributes };
    text = { ...baseCard.text };
    cardTags = [...(baseCard.tags ?? [])];
    orientation = baseCard.orientation;
  } else {
    const words = String(extOf(p, 'Card Type') ?? '').split(' ');
    const type = words.pop() || null;
    const domain = String(extOf(p, 'Domain') ?? '').split(';').map((d) => d.trim()).filter((d) => KNOWN_DOMAINS.has(d));
    classification = { type, supertype: words[0] || null, rarity, domain };
    attributes = { energy: num(extOf(p, 'Energy Cost')), power: num(extOf(p, 'Power Cost')), might: num(extOf(p, 'Might')) };
    const plain = String(extOf(p, 'Description') ?? '').replace(/<[^>]+>/g, '').trim();
    text = { rich: plain, plain, flavour: String(extOf(p, 'Flavor Text') ?? '').replace(/<[^>]+>/g, '').trim() };
    cardTags = String(extOf(p, 'Tag') ?? '').split(';').map((t) => t.trim()).filter(Boolean);
    orientation = type === 'Battlefield' ? 'landscape' : 'portrait';
  }
  return {
    id: `tcg-${p.productId}`,
    name,
    riftbound_id: `${setId.toLowerCase()}-${number.toLowerCase().replace(/\//g, '-').replace(/\s+/g, '')}`,
    tcgplayer_id: String(p.productId),
    collector_number: parseInt(number.replace(/^\D+/, ''), 10) || null,
    collector_label: number,
    attributes,
    classification,
    text,
    set: { set_id: setId, label: set?.label ?? setId },
    media: tcgMedia(p),
    tags: cardTags,
    orientation,
    metadata: {
      clean_name: name,
      alternate_art: false,
      printing_label: tags.length ? tags.join(' · ') : (set?.short ?? setId),
      ...(baseName ? { base_name: baseName } : {}),
      synthetic: true,
    },
    _source: 'tcgcsv',
  };
}

// Index the cards a promo can be a printing of, by gameplay name — base sets
// first, so a promo groups with the real card rather than another promo.
function indexBaseCards(cards) {
  const byKey = new Map();
  const ordered = [...cards].sort((a, b) => rules.printingRank(a) - rules.printingRank(b));
  for (const c of ordered) {
    if (c.classification?.type === 'Rune') continue;
    const key = rules.printingKey(c);
    if (!byKey.has(key)) byKey.set(key, c);
  }
  return byKey;
}

export async function addMissingPrintings(cards, tcgcsvBase) {
  const have = new Set(cards.map((c) => (c.tcgplayer_id ? String(c.tcgplayer_id) : null)).filter(Boolean));
  const groups = await fetch(`${tcgcsvBase}/groups`).then((r) => {
    if (!r.ok) throw new Error(`groups ${r.status}`);
    return r.json();
  });
  const lists = await Promise.all((groups.results ?? []).map((g) =>
    fetch(`${tcgcsvBase}/${g.groupId}/products`)
      .then((r) => (r.ok ? r.json() : { results: [] }))
      .then((d) => [g, d.results ?? []])
      .catch(() => [g, []])));
  const baseByKey = indexBaseCards(cards);
  const added = [];
  for (const [g, products] of lists) {
    const promoSet = PROMO_GROUPS[g.abbreviation];
    for (const p of products) {
      if (have.has(String(p.productId))) continue;
      const type = String(extOf(p, 'Card Type') ?? '');
      if (DOMAIN_RE.test(p.name ?? '') && type === 'Rune') {
        have.add(String(p.productId));
        added.push(runeCardFromProduct(p, g));
      } else if (promoSet && type && !/token/i.test(type) && extOf(p, 'Number')) {
        have.add(String(p.productId));
        added.push(promoCardFromProduct(p, promoSet, baseByKey));
      }
    }
  }
  return added.length ? [...cards, ...added] : cards;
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
