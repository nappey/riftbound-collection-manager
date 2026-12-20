import { isBattlefield } from './playset';

// Zone limits and cut suggestions for the deck builder. Pure functions: `R` is
// the active game's deck config (game.deck), so tests can drive them directly.

const sum = (m) => Object.values(m || {}).reduce((n, q) => n + q, 0);

/**
 * How many more copies of `card` each zone can take, and why a zone can't.
 * Limits are per zone: the bench is a place to park cards, so copies there
 * never use up the main deck's.
 * Returns { cap, qty, room, why }, each of the last three keyed by zone.
 */
export function zoneRoom(card, deck, R, battlefieldCount = 0) {
  const cap = R.copyCap(card);
  const qty = {
    main: deck.main?.[card.id] ?? 0,
    sideboard: deck.sideboard?.[card.id] ?? 0,
    bench: deck.bench?.[card.id] ?? 0,
  };
  const room = {}, why = {};
  for (const zone of ['main', 'sideboard', 'bench']) {
    room[zone] = Math.max(0, cap - qty[zone]);
    why[zone] = room[zone] ? '' : cap === 1 ? 'Already here (1 max)' : `Already at ${cap} copies`;
  }
  if (R.hasBattlefields && isBattlefield(card)) {
    const left = Math.max(0, R.battlefieldTarget - battlefieldCount);
    if (left < room.main) {
      room.main = left;
      if (!left) why.main = `All ${R.battlefieldTarget} battlefields chosen`;
    }
  }
  const used = sum(deck.sideboard);
  const sideLeft = Math.max(0, R.sideboardMax - used);
  if (sideLeft < room.sideboard) {
    room.sideboard = sideLeft;
    if (!sideLeft) why.sideboard = `Sideboard full (${used}/${R.sideboardMax})`;
  }
  return { cap, qty, room, why };
}

/** The new count for a card after changing it by `delta`, within the zone's limits. */
export function nextQty(zoneMap, zone, card, delta, R) {
  const prev = zoneMap?.[card?.id] ?? 0;
  const cap = card ? R.copyCap(card) : 3;
  const step = zone === 'sideboard' && delta > 0
    ? Math.max(0, Math.min(delta, R.sideboardMax - sum(zoneMap)))
    : delta;
  return Math.max(0, Math.min(Math.max(cap, prev), prev + step));
}

const HIGH_COST = 5;

/**
 * Which main-deck cards to cut first when a deck is over its size.
 * rows: [{ card, qty }] (no battlefields). `share` maps card id → 0–1, how
 * many of the deck's builds play it (omit without builds); `coreMain` is the
 * core's main deck. Cards tagged core or amazing, and the core's own copies,
 * are left out. Returns [{ card, qty, reasons }], best cut first.
 */
export function cutSuggestions(rows, { tags = {}, championId = null, costOf, share = null, coreMain = {}, limit = 5 }) {
  const total = rows.reduce((n, r) => n + r.qty, 0) || 1;
  const heavy = rows.reduce((n, r) => n + ((costOf(r.card) ?? 0) >= HIGH_COST ? r.qty : 0), 0) / total;
  const out = [];
  for (const { card, qty } of rows) {
    const tag = tags[card.id];
    if (tag === 'core' || tag === 'amazing') continue;
    if (card.id === championId && qty === 1) continue; // the chosen champion stays
    if (qty <= (coreMain[card.id] ?? 0)) continue;
    const cost = costOf(card);
    const reasons = [];
    let score = 0;
    if (tag === 'bad') { score += 6; reasons.push('tagged bad'); }
    if (tag === 'flex') { score += 3; reasons.push('tagged flex'); }
    const s = share?.get(card.id);
    if (s != null && s < 0.5) { score += (1 - s) * 4; reasons.push(`in ${Math.round(s * 100)}% of builds`); }
    if (heavy > 0.2 && (cost ?? 0) >= HIGH_COST) { score += 2; reasons.push(`costs ${cost}, top-heavy curve`); }
    if (qty === 1) { score += 1; reasons.push('only 1 copy'); }
    if (reasons.length) out.push({ card, qty, reasons, score });
  }
  return out
    .sort((a, b) => b.score - a.score || a.qty - b.qty || a.card.name.localeCompare(b.card.name))
    .slice(0, limit)
    .map(({ card, qty, reasons }) => ({ card, qty, reasons }));
}
