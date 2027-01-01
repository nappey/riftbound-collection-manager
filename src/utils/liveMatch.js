// What the team sees of an event being played: one small status per person,
// built from the play screen's match (utils/playMatch.js).
import { tally } from './matchups';
import { outcome, phase, series } from './playMatch';

export const LIVE_HOURS = 3; // matches schema.sql: older than this, nobody sees it

/** The status to share. `m` is the match on the play screen, or null between rounds. */
export function liveStatus({ gameId, event, rounds, legendId, m }) {
  // A match that stopped early counts as played: the row only knows won games.
  if (m?.ended) return liveStatus({ gameId, event, rounds: [...rounds, { result: outcome(m) }], legendId, m: null });
  const at = m ? phase(m) : 'pick';
  const { w, l } = tally(rounds);
  const on = at !== 'pick';
  return {
    gameId, event: event.name.slice(0, 80), round: Math.min(99, rounds.length + 1), wins: w, losses: l, legendId: legendId ?? null,
    oppId: on ? m.opp : null, bestOf: on ? m.bestOf : 3, games: on ? m.games.map(g => g.r).filter(r => r !== 'D').join('').slice(0, 3) : '',
    playing: at === 'play',
    me: at === 'play' ? m.game.me : 0, them: at === 'play' ? m.game.them : 0, turn: at === 'play' ? Math.min(999, m.game.turn) : 1,
  };
}

const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : lo);
const id = (v) => (typeof v === 'string' && v.length > 0 && v.length <= 64 ? v : null);
/** A live_matches row, written by someone else's browser → only safe values. */
export function cleanLive(r) {
  const round = int(r.round, 1, 99), wins = int(r.wins, 0, 99), losses = int(r.losses, 0, 99);
  return {
    userId: r.user_id, gameId: id(r.game_id), event: typeof r.event_name === 'string' ? r.event_name.slice(0, 80) : '',
    round, wins, losses, draws: Math.max(0, round - 1 - wins - losses), // rounds played that were neither
    legendId: id(r.legend_id), oppId: id(r.opp_id), bestOf: r.best_of === 1 ? 1 : 3,
    games: /^[WL]{0,3}$/.test(r.games) ? r.games : '', playing: r.playing === true && !!id(r.opp_id),
    me: int(r.me, 0, 99), them: int(r.them, 0, 99), turn: int(r.turn, 1, 999), at: Date.parse(r.updated_at) || 0,
  };
}

/** Where they are → { kind: 'between' | 'ready' | 'playing' | 'done', text, w, l } (w, l: games in this round) */
export function liveStage(s) {
  const { w, l, winner } = series({ games: [...s.games].map(r => ({ r })), bestOf: s.bestOf });
  const n = s.games.length + 1;
  if (!s.oppId) return { kind: 'between', text: s.round === 1 ? 'Waiting for round 1' : `Waiting for round ${s.round}`, w, l };
  if (winner) return { kind: 'done', text: winner === 'W' ? 'Won the round' : 'Lost the round', w, l };
  if (!s.playing) return { kind: 'ready', text: n === 1 ? 'About to start' : `Siding for game ${n}`, w, l };
  return { kind: 'playing', text: [s.bestOf === 3 && `Game ${n}`, `turn ${s.turn}`].filter(Boolean).join(' · ').replace(/^t/, 'T'), w, l };
}

/**
 * Sends the newest status, at most once per `wait`. Anything newer replaces what
 * hasn't gone out yet; a failed send is tried again. null takes the status down.
 * send(status | null) rejects with { final: true } when trying again won't help.
 */
export function createPublisher(send, { wait = 1000, retry = 15000, onState = () => {} } = {}) {
  let next, timer = null, busy = false, last = null; // next: undefined = nothing to send
  const key = (s) => JSON.stringify(s);
  const arm = (ms) => { clearTimeout(timer); timer = setTimeout(flush, ms); };
  async function flush() {
    clearTimeout(timer); timer = null;
    if (busy || next === undefined) return;
    const sending = next;
    next = undefined; busy = true;
    let again = 0;
    try {
      await send(sending);
      last = key(sending);
      onState(sending ? 'live' : 'off');
    } catch (e) {
      last = e?.final ? key(sending) : null;
      onState(e?.final ? 'unavailable' : 'offline');
      if (!e?.final) { if (next === undefined) next = sending; again = retry; }
    }
    busy = false;
    if (next !== undefined) arm(again || wait);
  }
  return {
    set(status) {
      if (next === undefined ? !busy && key(status) === last : key(status) === key(next)) return;
      next = status;
      if (!timer && !busy) arm(wait);
    },
    flush,
  };
}
