// Daily card prices over time. The Pages workflow adds a day to the file every
// time it runs; the website and the app both read it. No imports here, so the
// build script can use it in Node.
//
//   { v: 1, dates: ['2026-12-19', …], prices: { [tcgplayerId]: [cents | null, …] } }

const DAY = 86400000;
const dayNo = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);
const KEEP_DAILY = 35;   // every day for the last five weeks…
const KEEP_TOTAL = 370;  // …then one a week, for about a year

/** The price tracked for a product: normal if it's printed, else foil. */
export const trackedPrice = (p) => p?.normal?.market ?? p?.foil?.market ?? null;

export const emptyHistory = () => ({ v: 1, dates: [], prices: {} });

/** Is this a history file we can read? */
export function validHistory(h) {
  return !!h && h.v === 1 && Array.isArray(h.dates) && !!h.prices && typeof h.prices === 'object';
}

/** Add (or replace) one day, then drop days past the limits above. */
export function addDay(history, date, priceMap) {
  const old = history.dates.map((d, i) => ({ d, i })).filter(x => x.d !== date);
  const rows = [...old, { d: date, i: -1 }].sort((a, b) => (a.d < b.d ? -1 : 1));
  const newest = dayNo(rows[rows.length - 1].d);
  const weeks = new Set();
  const kept = rows.filter(({ d }, at) => {
    const age = newest - dayNo(d);
    if (at === rows.length - 1 || age <= KEEP_DAILY) return true;
    if (age > KEEP_TOTAL) return false;
    const week = Math.floor(dayNo(d) / 7);
    if (weeks.has(week)) return false;
    weeks.add(week);
    return true;
  });
  const prices = {};
  for (const id of new Set([...Object.keys(history.prices), ...Object.keys(priceMap)])) {
    const was = history.prices[id];
    const now = trackedPrice(priceMap[id]);
    const line = kept.map(({ i }) => (i === -1 ? (now == null ? null : Math.round(now * 100)) : was?.[i] ?? null));
    if (line.some(x => x != null)) prices[id] = line;
  }
  return { v: 1, dates: kept.map(x => x.d), prices };
}

/** One card's [{ date, price }], oldest first, skipping days with no price. */
export function seriesFor(history, tcgId, days = Infinity) {
  const line = history?.prices?.[tcgId];
  if (!line?.length) return [];
  const end = dayNo(history.dates[history.dates.length - 1]);
  return history.dates
    .map((date, i) => ({ date, price: line[i] == null ? null : line[i] / 100 }))
    .filter(p => p.price != null && end - dayNo(p.date) <= days);
}

/** Change over roughly `days`: { from, to, diff, pct, since }, or null without two prices. */
export function priceChange(history, tcgId, days) {
  const s = seriesFor(history, tcgId);
  if (s.length < 2) return null;
  const to = s[s.length - 1];
  const target = dayNo(to.date) - days;
  // The latest price at least that old; failing that, the oldest we have.
  const from = [...s].reverse().find(p => dayNo(p.date) <= target) ?? s[0];
  if (from === to) return null;
  return { from: from.price, to: to.price, diff: to.price - from.price, pct: from.price ? (to.price - from.price) / from.price : 0, since: from.date };
}

/**
 * Biggest movers among [{ card, qty }]: { rows, total } with rows
 * [{ card, qty, ...change, moved }] sorted by money moved, and the total over
 * every card that has a price then and now. Moves under `min` dollars are noise.
 */
export function priceMoves(history, items, days, { min = 0.25 } = {}) {
  const rows = [];
  const total = { from: 0, to: 0 };
  for (const { card, qty } of items) {
    const c = card?.tcgplayer_id != null ? priceChange(history, card.tcgplayer_id, days) : null;
    if (!c || !qty) continue;
    total.from += c.from * qty; total.to += c.to * qty;
    if (Math.abs(c.diff) >= min) rows.push({ card, qty, ...c, moved: c.diff * qty });
  }
  rows.sort((a, b) => Math.abs(b.moved) - Math.abs(a.moved));
  return { rows, total: { ...total, diff: total.to - total.from } };
}
