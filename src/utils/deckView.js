import { isBattlefield } from './playset';

// Helpers for showing a list (shared deck workspace, opened deck links).

const TYPE_ORDER = ['Champion', 'Unit', 'Spell', 'Gear', 'Battlefield'];

/** { id: qty } → [[type, [{ card, qty }]]], champions first, cheapest first within a type. */
export function groupByType(map, cardById) {
  const groups = new Map();
  for (const [id, qty] of Object.entries(map)) {
    const card = cardById.get(id);
    if (!card) continue;
    const t = card.classification?.supertype === 'Champion' ? 'Champion' : card.classification?.type ?? 'Other';
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push({ card, qty });
  }
  const rank = (t) => (TYPE_ORDER.indexOf(t) + 1 || 99);
  return [...groups.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]))
    .map(([type, rows]) => [type, rows.sort((a, b) => (a.card.attributes?.energy ?? 0) - (b.card.attributes?.energy ?? 0) || a.card.name.localeCompare(b.card.name))]);
}

/** Main-deck copies at each energy cost; the last slot is `max` and up. */
export function energyCurve(main, cardById, max = 7) {
  const out = Array(max + 1).fill(0);
  for (const [id, q] of Object.entries(main ?? {})) {
    const c = cardById.get(id);
    if (c && q > 0 && !isBattlefield(c)) out[Math.min(max, Math.max(0, c.attributes?.energy ?? 0))] += q;
  }
  return out;
}

/** Copies in a list: { main (without battlefields), battlefields, sideboard }. Unknown cards are left out. */
export function listCounts(list, cardById) {
  const n = { main: 0, battlefields: 0, sideboard: 0 };
  for (const [id, q] of Object.entries(list?.main ?? {})) {
    const c = cardById.get(id);
    if (c && q > 0) n[isBattlefield(c) ? 'battlefields' : 'main'] += q;
  }
  for (const [id, q] of Object.entries(list?.sideboard ?? {})) if (cardById.has(id) && q > 0) n.sideboard += q;
  return n;
}

/** Suggestion rows (see suggestions.js) → { main: { id: change }, sideboard: {…} }, the part that fits. */
export function rowsToChanges(rows) {
  const out = { main: {}, sideboard: {} };
  for (const { zone, card, fits } of rows ?? []) if (fits) out[zone][card.id] = fits;
  return out;
}

/** A list with changes applied. */
export function withChanges(list, changes) {
  const next = { ...list };
  for (const zone of ['main', 'sideboard']) {
    const map = { ...list?.[zone] };
    for (const [id, d] of Object.entries(changes?.[zone] ?? {})) {
      const to = (map[id] ?? 0) + d;
      if (to > 0) map[id] = to; else delete map[id];
    }
    next[zone] = map;
  }
  return next;
}
