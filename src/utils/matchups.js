// Win/loss records by build and opponent legend, for the matchup board.

/** Fewer games than this don't say much, so the board leaves them uncolored. */
export const MIN_GAMES = 3;

const blank = () => ({ w: 0, l: 0, matches: [] });
const count = (cell, m) => { if (m.result === 'W') cell.w += 1; else cell.l += 1; cell.matches.push(m); };

/** Games in a record. */
export const games = (c) => (c ? c.w + c.l : 0);
/** Win share, 0–1 (null with no games). */
export const winRate = (c) => (games(c) ? c.w / games(c) : null);
/** How a record reads: 'few' below MIN_GAMES, else 'good' / 'bad' / 'even'. */
export function tone(c, min = MIN_GAMES) {
  if (games(c) < min) return 'few';
  const r = winRate(c);
  return r > 0.5 ? 'good' : r < 0.5 ? 'bad' : 'even';
}

/**
 * matches × builds → { opps, rows, all }.
 *   opps: opponent legend ids, most played first
 *   rows: [{ id, name, total, byOpp: Map(oppId → record) }] — one per build that
 *         has played, in the order given, then one for matches with no build
 *   all:  the same shape over every match
 * A record is { w, l, matches }.
 */
export function matchupBoard(matches, builds = []) {
  const known = new Map(builds.map(b => [b.id, b.name]));
  const rows = new Map();
  const all = { id: 'all', name: 'All games', total: blank(), byOpp: new Map() };
  const add = (row, m) => {
    count(row.total, m);
    if (!row.byOpp.has(m.oppLegendId)) row.byOpp.set(m.oppLegendId, blank());
    count(row.byOpp.get(m.oppLegendId), m);
  };
  for (const m of matches ?? []) {
    if (!m?.oppLegendId) continue;
    const id = known.has(m.buildId) ? m.buildId : null;
    if (!rows.has(id)) rows.set(id, { id, name: id ? known.get(id) : builds.length ? 'No build set' : 'This deck', total: blank(), byOpp: new Map() });
    add(rows.get(id), m);
    add(all, m);
  }
  const opps = [...all.byOpp.entries()].sort((a, b) => games(b[1]) - games(a[1])).map(([id]) => id);
  const ordered = [...builds.map(b => rows.get(b.id)), rows.get(null)].filter(Boolean);
  return { opps, rows: ordered, all };
}

/** A deck's record and when it was last played, for the deck list. */
export function deckRecord(deck) {
  const ms = deck?.matches ?? [];
  const w = ms.filter(m => m.result === 'W').length;
  return { w, l: ms.length - w, n: ms.length, last: ms.reduce((t, m) => Math.max(t, m.ts ?? 0), 0) || null };
}

/** Best-of-N: wins and losses so far and who has taken it (null while undecided). */
export function seriesState(results, bestOf) {
  const w = results.filter(r => r === 'W').length;
  const l = results.length - w;
  const need = Math.floor(bestOf / 2) + 1;
  return { w, l, winner: w >= need ? 'W' : l >= need ? 'L' : null };
}
