// The match being played: one game or a best of three, kept as a plain object
// so it can be saved after every tap and picked up again.
//
//   { opp, bestOf, buildId?, note, games: [finished game], game: current game,
//     clock: null | { min, left, since }, ended: null | { r, withGame } }
//   finished game: { r: 'W'|'L'|'D', me, them, turns, ms, dice, mine, theirs }
//   current game:  { on, me, them, turn, dice, mine, theirs, ran, since }
// `mine`/`theirs` are battlefield ids. The clock has run for `ran` ms, plus the
// time from `since` when it's going. The round clock counts down the same way:
// `left` ms, less the time from `since`. `ended` is set when the match stops before
// someone has taken it; `withGame` means finishing the last game is what ended it.
import { seriesState } from './matchups';

export const ROUND_MINUTES = 60; // recommended for Swiss rounds (Tournament Rules 604.1)
export const EXTRA_TURNS = 3;    // after the turn in which time is called (408.2.a)
export const LEAD_TO_WIN = 2;    // points ahead that win an unfinished game (408.2.b)

const wl = (v) => (v === 'W' || v === 'L' ? v : null);
const wld = (v) => (v === 'D' ? v : wl(v));
const int = (v, lo = 0) => (Number.isFinite(v) ? Math.max(lo, Math.floor(v)) : lo);
const id = (v) => (typeof v === 'string' && v ? v : null);

export const freshGame = () => ({ on: false, me: 0, them: 0, turn: 1, dice: null, mine: null, theirs: null, ran: 0, since: null });
export const freshClock = (min) => (min > 0 ? { min, left: min * 60000, since: null } : null);
export const freshMatch = (bestOf = 1, minutes = 0) => ({ opp: '', bestOf: bestOf === 3 ? 3 : 1, note: '', games: [], game: freshGame(), clock: freshClock(minutes), ended: null });

/** Time on the current game's clock. */
export const elapsed = (g, now) => g.ran + (g.since ? Math.max(0, now - g.since) : 0);

const withGame = (m, p) => ({ ...m, game: { ...m.game, ...p } });
const running = (g, now) => (g.since || g.ran ? {} : { since: now }); // the first tap starts the clock


// ── Round clock ──
/** ms left in the round; below zero once time has been called. null without a clock. */
export const clockLeft = (m, now) => (m.clock ? m.clock.left - (m.clock.since ? Math.max(0, now - m.clock.since) : 0) : null);
export const timeUp = (m, now) => !!m.clock && clockLeft(m, now) <= 0;
export const setClock = (m, minutes) => ({ ...m, clock: freshClock(minutes) });
export const runClock = (m, on, now) => (m.clock && !!m.clock.since !== on ? { ...m, clock: { ...m.clock, left: clockLeft(m, now), since: on ? now : null } } : m);
/** Match the clock on the wall: add or take off time. */
export const nudgeClock = (m, ms) => (m.clock ? { ...m, clock: { ...m.clock, left: m.clock.left + ms } } : m);

/** The round clock starts with the first game. */
export const startGame = (m, now) => {
  const on = withGame(m, { on: true });
  return m.clock && !m.clock.since && m.clock.left === m.clock.min * 60000 && !m.games.length ? runClock(on, true, now) : on;
};
export const score = (m, who, by, max, now) => withGame(m, { ...running(m.game, now), [who]: Math.min(max, Math.max(0, m.game[who] + by)) });
export const turn = (m, by, now) => withGame(m, { ...running(m.game, now), turn: Math.max(1, m.game.turn + by) });
export const toggleClock = (m, now) => withGame(m, m.game.since ? { ran: elapsed(m.game, now), since: null } : { since: now });
export const setGame = withGame;

/** Finish the current game and get the next one ready. */
export function endGame(m, r, now) {
  const g = m.game;
  const done = { r, me: g.me, them: g.them, turns: g.turn, ms: elapsed(g, now), dice: g.dice, mine: g.mine, theirs: g.theirs };
  const next = { ...m, games: [...m.games, done], game: freshGame() };
  // No new game starts after time (408.2.d), and a single game can end in a draw.
  const over = !series(next).winner && (m.bestOf === 1 || timeUp(m, now));
  return over ? { ...next, ended: { r: leader(next), withGame: true } } : next;
}

/** Ahead on games → 'W' / 'L'; level → 'D' (408.3). */
export function leader(m) {
  const { w, l } = series(m);
  return w > l ? 'W' : l > w ? 'L' : 'D';
}

/** Stop here with this result. A single game under way is finished with it. */
export const endMatch = (m, r, now) => (m.bestOf === 1 && m.game.on ? endGame(m, r, now) : { ...m, ended: { r, withGame: false } });

/** Take back the last result: that game is on again, with its clock stopped. */
export function undoGame(m) {
  if (m.ended && !m.ended.withGame) return { ...m, ended: null };
  const g = m.games.at(-1);
  if (!g) return m;
  return { ...m, ended: null, games: m.games.slice(0, -1), game: { on: true, me: g.me, them: g.them, turn: g.turns, dice: g.dice, mine: g.mine, theirs: g.theirs, ran: g.ms, since: null } };
}

export const series = (m) => seriesState(m.games.map(g => g.r), m.bestOf);

/** The match's result, or null while it's still going. */
export const outcome = (m) => m.ended?.r ?? series(m).winner;

/** Which screen the match is on. */
export const phase = (m) => (!m.opp ? 'pick' : outcome(m) ? 'done' : m.game.on ? 'play' : 'ready');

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
  const g = raw.game ?? {}, c = raw.clock;
  return {
    opp: id(raw.opp) ?? '', bestOf: raw.bestOf === 1 ? 1 : 3,
    note: typeof raw.note === 'string' ? raw.note : '',
    ...(raw.buildId === null || id(raw.buildId) ? { buildId: raw.buildId } : {}),
    // Rounds saved by the old tournament mode are just 'W'/'L' with dice alongside.
    games: raw.games.map((x, i) => (typeof x === 'string' ? { r: x, dice: raw.rolls?.[i] } : x)).filter(x => wld(x?.r)).map(x => ({
      r: x.r, me: int(x.me), them: int(x.them), turns: int(x.turns, 1), ms: int(x.ms), dice: wl(x.dice), mine: id(x.mine), theirs: id(x.theirs),
    })),
    game: {
      on: !!g.on, me: int(g.me), them: int(g.them), turn: int(g.turn, 1), ran: int(g.ran), since: g.since > 0 ? g.since : null,
      dice: wl(g.dice ?? raw.rolls?.[raw.games.length]), mine: id(g.mine), theirs: id(g.theirs),
    },
    clock: c?.min > 0 && Number.isFinite(c.left) ? { min: int(c.min, 1), left: c.left, since: c.since > 0 ? c.since : null } : null,
    ended: wld(raw.ended?.r) ? { r: raw.ended.r, withGame: !!raw.ended.withGame } : null,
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
