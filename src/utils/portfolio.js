// What a collection is worth: now, and how the cards in it have moved.
import { trackedPrice } from './priceHistory';

const DAY = 86400000;
const dayNo = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);

/**
 * Every owned printing with its value, most valuable first:
 * { items: [{ card, qty, normalValue, foilValue, value }], total, normalValue, foilValue, unpriced }
 * `unpriced` counts copies with no market price, which add nothing to the total.
 */
export function holdings(cards, collection, foilCollection, prices) {
  const items = [];
  const sum = { total: 0, normalValue: 0, foilValue: 0, unpriced: 0 };
  for (const card of cards) {
    const n = collection[card.id] ?? 0;
    const f = foilCollection[card.id] ?? 0;
    if (n + f <= 0) continue;
    const p = prices[card.tcgplayer_id] ?? {};
    const normal = p.normal?.market ?? null;
    const foil = p.foil?.market ?? normal;
    const normalValue = n * (normal ?? 0);
    const foilValue = f * (foil ?? 0);
    const value = normalValue + foilValue;
    sum.normalValue += normalValue;
    sum.foilValue += foilValue;
    sum.total += value;
    if (normal == null) sum.unpriced += n;
    if (foil == null) sum.unpriced += f;
    items.push({ card, qty: n + f, normalValue, foilValue, value });
  }
  items.sort((a, b) => b.value - a.value || a.card.name.localeCompare(b.card.name));
  return { items, ...sum };
}

/**
 * Past value of the cards owned today. The history keeps one price per card, so
 * a holding's value is scaled by how that price moved; that makes the last point
 * exactly today's value. A day without a price uses the last known one, and days
 * before a card's first price use that first one, so a new set coming out never
 * looks like a gain.
 * → { dates, totals, lines: Map<cardId, number[]> }, or null without history.
 */
export function valueHistory(history, items, prices, today) {
  if (!history) return null;
  const keep = history.dates.map((d, i) => ({ d, i })).filter(({ d }) => d < today);
  if (!keep.length) return null;
  const dates = [...keep.map(({ d }) => d), today];
  const totals = dates.map(() => 0);
  const lines = new Map();
  for (const { card, value } of items) {
    if (!value) continue;
    const now = trackedPrice(prices[card.tcgplayer_id]);
    const past = keep.map(({ i }) => history.prices[card.tcgplayer_id]?.[i] ?? null);
    let last = past.find((c) => c != null) ?? null;
    const line = now && last != null
      ? [...past.map((c) => { last = c ?? last; return (value * last) / 100 / now; }), value]
      : dates.map(() => value);
    line.forEach((v, i) => { totals[i] += v; });
    lines.set(card.id, line);
  }
  return { dates, totals, lines };
}

/** Where a range of `days` starts in `dates`: the latest day at least that old, else the first. */
export function rangeStart(dates, days) {
  const target = dayNo(dates[dates.length - 1]) - days;
  let at = 0;
  dates.forEach((d, i) => { if (dayNo(d) <= target) at = i; });
  return at;
}

/** Change of one line of values from index `start` to now. */
export function change(line, start) {
  const from = line[start];
  const to = line[line.length - 1];
  return { from, to, diff: to - from, pct: from ? (to - from) / from : null };
}

/** Holdings grouped by `keyOf(card)`: [{ key, value, qty, diff, pct }], most valuable first. */
export function groupHoldings(items, keyOf, past, start) {
  const groups = new Map();
  for (const { card, qty, value } of items) {
    const key = keyOf(card);
    const g = groups.get(key) ?? { key, value: 0, qty: 0, from: 0 };
    g.value += value;
    g.qty += qty;
    g.from += past?.lines.get(card.id)?.[start] ?? value;
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, diff: g.value - g.from, pct: g.from ? (g.value - g.from) / g.from : null }))
    .sort((a, b) => b.value - a.value);
}
