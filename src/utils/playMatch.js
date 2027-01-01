// The match being played: one game or a best of three, kept as a plain object
// so it can be saved after every tap and picked up again.
//
//   { opp, bestOf, buildId?, note, games: [finished game], game: current game }
//   finished game: { r: 'W'|'L', me, them, turns, ms, dice, mine, theirs }
//   current game:  { on, me, them, turn, dice, mine, theirs, ran, since }
// `mine`/`theirs` are battlefield ids. The clock has run for `ran` ms, plus the
// time from `since` when it's going.
import { seriesState } from './matchups';

const wl = (v) => (v === 'W' || v === 'L' ? v : null);
const int = (v, lo = 0) => (Number.isFinite(v) ? Math.max(lo, Math.floor(v)) : lo);
const id = (v) => (typeof v === 'string' && v ? v : null);

export const freshGame = () => ({ on: false, me: 0, them: 0, turn: 1, dice: null, mine: null, theirs: null, ran: 0, since: null });
export const freshMatch = (bestOf = 1) => ({ opp: '', bestOf: bestOf === 3 ? 3 : 1, note: '', games: [], game: freshGame() });

/** Time on the current game's clock. */
export const elapsed = (g, now) => g.ran + (g.since ? Math.max(0, now - g.since) : 0);

const withGame = (m, p) => ({ ...m, game: { ...m.game, ...p } });
const running = (g, now) => (g.since || g.ran ? {} : { since: now }); // the first tap starts the clock

export const startGame = (m) => withGame(m, { on: true });
export const score = (m, who, by, max, now) => withGame(m, { ...running(m.game, now), [who]: Math.min(max, Math.max(0, m.game[who] + by)) });
export const turn = (m, by, now) => withGame(m, { ...running(m.game, now), turn: Math.max(1, m.game.turn + by) });
export const toggleClock = (m, now) => withGame(m, m.game.since ? { ran: elapsed(m.game, now), since: null } : { since: now });
export const setGame = withGame;

/** Finish the current game and get the next one ready. */
export function endGame(m, r, now) {
  const g = m.game;
  const done = { r, me: g.me, them: g.them, turns: g.turn, ms: elapsed(g, now), dice: g.dice, mine: g.mine, theirs: g.theirs };
  return { ...m, games: [...m.games, done], game: freshGame() };
}

/** Take back the last result: that game is on again, with its clock stopped. */
export function undoGame(m) {
  const g = m.games.at(-1);
  if (!g) return m;
  return { ...m, games: m.games.slice(0, -1), game: { on: true, me: g.me, them: g.them, turn: g.turns, dice: g.dice, mine: g.mine, theirs: g.theirs, ran: g.ms, since: null } };
}

export const series = (m) => seriesState(m.games.map(g => g.r), m.bestOf);

/** Which screen the match is on. */
export const phase = (m) => (!m.opp ? 'pick' : series(m).winner ? 'done' : m.game.on ? 'play' : 'ready');

/** Anything that would be missed if it were thrown away. */
export const inProgress = (m) => !!m.opp && (m.games.length > 0 || m.game.on);

const scored = (g) => g.me > 0 || g.them > 0;

/** The match as it goes into the deck's history. Leaves out what wasn't kept track of. */
export function toRecord(m, result) {
  const note = m.note.trim().slice(0, 500);
  const base = { oppLegendId: m.opp, result, dice: m.games[0]?.dice ?? null, ...(note ? { note } : {}) };
  const ms = m.games.reduce((n, g) => n + g.ms, 0);
  const fields = m.games.map(g => ({
    r: g.r,
    ...(scored(g) ? { score: [g.me, g.them] } : {}),
    ...(g.turns > 1 ? { turns: g.turns } : {}),
    ...(g.dice ? { dice: g.dice } : {}),
    ...(g.mine ? { mine: g.mine } : {}),
    ...(g.theirs ? { theirs: g.theirs } : {}),
  }));
  const log = fields.some(f => Object.keys(f).length > 1) ? { gameLog: fields } : {};
  if (m.bestOf === 1) {
    const [g] = fields;
    return { ...base, ...(g?.score ? { score: g.score } : {}), ...(g?.turns ? { turns: g.turns } : {}), ...(ms ? { durationMs: ms } : {}), ...(g?.mine || g?.theirs ? log : {}) };
  }
  return { ...base, games: m.games.map(g => g.r).join(''), ...(ms ? { durationMs: ms } : {}), ...log };
}

function clean(raw) {
  const g = raw.game ?? {};
  return {
    opp: id(raw.opp) ?? '', bestOf: raw.bestOf === 1 ? 1 : 3,
    note: typeof raw.note === 'string' ? raw.note : '',
    ...(raw.buildId === null || id(raw.buildId) ? { buildId: raw.buildId } : {}),
    // Rounds saved by the old tournament mode are just 'W'/'L' with dice alongside.
    games: raw.games.map((x, i) => (typeof x === 'string' ? { r: x, dice: raw.rolls?.[i] } : x)).filter(x => wl(x?.r)).map(x => ({
      r: x.r, me: int(x.me), them: int(x.them), turns: int(x.turns, 1), ms: int(x.ms), dice: wl(x.dice), mine: id(x.mine), theirs: id(x.theirs),
    })),
    game: {
      on: !!g.on, me: int(g.me), them: int(g.them), turn: int(g.turn, 1), ran: int(g.ran), since: g.since > 0 ? g.since : null,
      dice: wl(g.dice ?? raw.rolls?.[raw.games.length]), mine: id(g.mine), theirs: id(g.theirs),
    },
  };
}

const parse = (text) => { try { return JSON.parse(text) ?? {}; } catch { return {}; } };
/** { deckId: match } out of storage, including the old one-round format. */
function all(text) {
  const raw = parse(text);
  const byDeck = raw.decks && typeof raw.decks === 'object' ? raw.decks : raw.deckId ? { [raw.deckId]: raw } : {};
  return Object.fromEntries(Object.entries(byDeck).filter(([, m]) => Array.isArray(m?.games)).map(([k, m]) => [k, clean(m)]));
}

/** This deck's match from storage text, or null. */
export const readMatch = (text, deckId) => all(text)[deckId] ?? null;
/** Storage text with this deck's match put in; other decks' matches stay. */
export function writeMatch(text, deckId, m) {
  const decks = all(text);
  if (m.opp) decks[deckId] = m; else delete decks[deckId];
  return JSON.stringify({ decks });
}

/** Legends to pick from: the ones played most first, then by name. */
export function byFaced(legends, matches) {
  const n = new Map();
  for (const m of matches) n.set(m.oppLegendId, (n.get(m.oppLegendId) ?? 0) + 1);
  return legends.map(card => ({ card, n: n.get(card.id) ?? 0 })).sort((a, b) => b.n - a.n || a.card.name.localeCompare(b.card.name));
}
