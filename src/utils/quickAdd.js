// "3 tideturner side" in the search box: how many, which card, which zone.

const ZONES = {
  main: 'main', m: 'main', deck: 'main',
  side: 'sideboard', sideboard: 'sideboard', sb: 'sideboard', s: 'sideboard',
  bench: 'bench', b: 'bench',
};
const norm = (s) => String(s).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Read a quick-add line. Null unless it starts with a number or ends with a
 * zone — plain words stay an ordinary search. A minus removes copies.
 * Returns { qty, name, zone }.
 */
export function parseQuickAdd(text) {
  let rest = String(text ?? '').trim();
  const lead = /^([+-]?)(\d{1,2})\s*x?\s+(?=\S)/i.exec(rest);
  let qty = 1;
  if (lead) {
    qty = Number(lead[2]) * (lead[1] === '-' ? -1 : 1);
    rest = rest.slice(lead[0].length).trim();
  }
  const tail = /\s+(?:(?:to|in)\s+)?([a-z]+)$/i.exec(rest);
  let zone = null;
  // One-letter zones only count after a number, so "potion b" stays a search.
  if (tail && Object.hasOwn(ZONES, tail[1].toLowerCase()) && (lead || tail[1].length > 1)) {
    zone = ZONES[tail[1].toLowerCase()];
    rest = rest.slice(0, tail.index).trim();
  }
  if ((!lead && !zone) || !rest || !qty) return null;
  return { qty, name: rest, zone: zone ?? 'main' };
}

/** The card a typed name means: exact, then starts-with, then every word in it. Null if none. */
export function findQuickCard(name, cards) {
  const q = norm(name);
  if (!q) return null;
  const words = q.split(' ');
  let best = null, bestScore = 9;
  for (const c of cards) {
    const n = norm(c.name);
    const parts = n.split(' ');
    const score = n === q ? 0
      : n.startsWith(q) ? 1
      : words.every(w => parts.some(p => p.startsWith(w))) ? 2
      : n.includes(q) ? 3 : 9;
    if (score < bestScore || (score === bestScore && score < 9 && c.name.length < best.name.length)) { best = c; bestScore = score; }
  }
  return best;
}
