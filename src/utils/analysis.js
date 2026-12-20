import { isAlwaysFoil, playsetTarget } from './playset';
import { rulesFor } from '../games/rules';
import { PROMO_FOLD_SETS } from '../games/riftboundRules';

// Riftbound promo sets whose cards are folded into their base card in the main
// view. Re-exported for the Riftbound-only components (RuneBox, PromoBox…).
export { PROMO_FOLD_SETS };

// A card counts toward set completion / playset math if it's a real,
// stand-alone card (for Riftbound: not a Rune, not a folded promo reprint).
export function isPlaysetEligible(card) {
  return rulesFor(card).isPlaysetEligible(card);
}

// How many copies make this card "complete": 1 for singletons
// (Legends/Battlefields), 12 for Runes, otherwise a playset of 3.
export function cardTarget(card) {
  return playsetTarget(card);
}

// Copies owned that count toward completion. Always-foil cards (rares,
// showcase, alt art…) only have a foil printing, so only foils count.
export function ownedTotal(card, collection, foilCollection) {
  const n = collection[card.id] ?? 0;
  const f = foilCollection[card.id] ?? 0;
  return isAlwaysFoil(card) ? f : n + f;
}

// Estimated price to acquire one more copy of this card.
export function unitPrice(card, prices) {
  const p = prices[card.tcgplayer_id] ?? {};
  if (isAlwaysFoil(card)) return p.foil?.market ?? p.foil?.low ?? p.normal?.market ?? null;
  return p.normal?.market ?? p.normal?.low ?? null;
}

// The price a card's tile shows: market only, so a lone seller's asking price
// never decides a filter or a sort.
export function shownPrice(card, prices) {
  const p = prices[card.tcgplayer_id];
  return (isAlwaysFoil(card) ? p?.foil?.market : p?.normal?.market) ?? null;
}

// Is a price inside the range typed into the filters? min/max are text boxes, so
// '' means no limit. A card without a price never matches a set range.
export function inPriceRange(price, min, max) {
  const lo = min === '' || min == null ? null : Number(min);
  const hi = max === '' || max == null ? null : Number(max);
  if (lo == null && hi == null) return true;
  if (price == null) return false;
  const [from, to] = lo != null && hi != null && lo > hi ? [hi, lo] : [lo, hi];
  return (from == null || price >= from) && (to == null || price <= to);
}

// "$1–$5", "$20+", "Up to $2", or '' when no range is set.
export function priceRangeLabel(min, max) {
  const [lo, hi] = min !== '' && max !== '' && Number(min) > Number(max) ? [max, min] : [min, max];
  if (lo !== '' && hi !== '') return `$${lo}–$${hi}`;
  if (lo !== '') return `$${lo}+`;
  if (hi === '0.99') return 'Under $1';
  return hi !== '' ? `Up to $${hi}` : '';
}

// Market value of the copies currently owned of this card (normal + foil).
export function cardMarketValue(card, collection, foilCollection, prices) {
  const p = prices[card.tcgplayer_id] ?? {};
  const n = collection[card.id] ?? 0;
  const f = foilCollection[card.id] ?? 0;
  return n * (p.normal?.market ?? 0) + f * (p.foil?.market ?? p.normal?.market ?? 0);
}

// Some printings only exist in one finish on TCGplayer — e.g. Riftbound
// Overnumbered commons are foil-only even though their rarity says "common",
// so the app tracks them as normal copies. Fill the missing finish from the
// one that's listed so every lookup (tiles, merchant, stats, exports) prices
// the physical card instead of finding nothing. `foilOnly` lets the UI avoid
// showing the same number twice.
export function completePrices(priceMap) {
  const out = {};
  for (const [id, p] of Object.entries(priceMap ?? {})) {
    if (!p) continue;
    if (!p.normal && p.foil) out[id] = { ...p, normal: p.foil, foilOnly: true };
    else out[id] = p;
  }
  return out;
}

export function fmt$(n) {
  return '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
