// Win/loss/draw records by build and opponent legend, for the matchup board.
// A match's result is 'W', 'L' or 'D'.

/** Fewer games than this don't say much, so the board leaves them uncolored. */
export const MIN_GAMES = 3;

/** Count one result into a { w, l, d } record. */
export function addResult(rec, result) {
  const k = result === 'W' ? 'w' : result === 'D' ? 'd' : 'l';
  rec[k] = (rec[k] ?? 0) + 1;
  return rec;
}
/** Matches → { w, l, d, n } */
export const tally = (ms) => ({ ...ms.reduce((r, m) => addResult(r, m.result), { w: 0, l: 0, d: 0 }), n: ms.length });
/** "3–1", or "3–1–1" once there's a draw. */
export const recordText = (c, dash = '–') => [c.w, c.l, ...(c.d ? [c.d] : [])].join(dash);
export const RESULT_NAME = { W: 'Win', L: 'Loss', D: 'Draw' };
export const RESULT_CLASS = { W: 'win', L: 'loss', D: 'draw' };
/** A best-of's finished games ('WLD') → "1–1–1" */
export const gamesText = (s) => recordText(tally([...s].map(result => ({ result }))));

const blank = () => ({ w: 0, l: 0, d: 0, matches: [] });
const count = (cell, m) => { addResult(cell, m.result); cell.matches.push(m); };

/** Games in a record. */
export const games = (c) => (c ? c.w + c.l + (c.d ?? 0) : 0);
/** Share of decided games won, 0–1; draws count neither way (null with none decided). */
export const winRate = (c) => (c && c.w + c.l ? c.w / (c.w + c.l) : null);
/** The same as a whole percent, for display ('–' with none decided). */
export const winPct = (c) => (winRate(c) == null ? null : Math.round(winRate(c) * 100));
/** How a record reads: 'few' below MIN_GAMES, else 'good' / 'bad' / 'even'. */
export function tone(c, min = MIN_GAMES) {
  if (games(c) < min) return 'few';
  const r = winRate(c) ?? 0.5;
  return r > 0.5 ? 'good' : r < 0.5 ? 'bad' : 'even';
}

/**
 * matches × builds → { opps, rows, all }.
 *   opps: opponent legend ids, most played first
 *   rows: [{ id, name, total, byOpp: Map(oppId → record) }] — one per build that
 *         has played, in the order given, then one for matches with no build
 *   all:  the same shape over every match
 * A record is { w, l, d, matches }.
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
  return { ...tally(ms), last: ms.reduce((t, m) => Math.max(t, m.ts ?? 0), 0) || null };
}

/** Best-of-N: games won, lost and drawn so far and who has taken it (null while undecided). */
export function seriesState(results, bestOf) {
  const { w, l, d } = tally(results.map(result => ({ result })));
  const need = Math.floor(bestOf / 2) + 1;
  return { w, l, d, winner: w >= need ? 'W' : l >= need ? 'L' : null };
}
