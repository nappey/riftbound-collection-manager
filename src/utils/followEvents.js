// Following an event: what's worth telling you about since you last looked.
import { gamesText, recordText } from './matchups.js';
import { pairingOf, place, SAID } from './eventRounds.js';

const HOUR = 3600 * 1000;
const KEEP_FOLLOW_MS = 72 * HOUR;
/** Rounds are watched from just before an event until it's surely over. */
export const isOnSoon = (startsAt, now) => now > startsAt - HOUR / 4 && now < startsAt + 14 * HOUR;

/** Followed events, { id: when it starts }, as saved. Old ones are dropped. */
export const cleanFollowed = (v, now) => Object.fromEntries(Object.entries(v && typeof v === 'object' && !Array.isArray(v) ? v : {})
  .filter(([id, at]) => /^\d{6,25}$/.test(id) && Number.isFinite(at) && now - at < KEEP_FOLLOW_MS).slice(0, 50));

const who = (p) => (p.you ? 'You' : p.name);

/** What you've been told about an event, small enough to keep: { round, results: ['Round 1/Melo'], over }. */
export const seenOf = (play) => ({
  round: play?.label ?? null, over: !!play?.over,
  results: (play?.players ?? []).flatMap((p) => p.rounds.filter((r) => r.result && r.opp).map((r) => `${r.label}/${p.name}`)),
});

/**
 * One event's news since `seen` (seenOf(); null the first time, which is quiet)
 * → null, or { title, lines }: the final results, else a new round's pairings, else results that came in.
 */
export function newsOf({ play }, seen) {
  if (!play || !seen) return null;
  const players = [...play.players].sort((a, b) => !!b.you - !!a.you); // you first
  if (play.over) {
    return seen.over ? null : { title: 'Final results', lines: players.map((p) => `${who(p)}: ${recordText(p)}${p.rank ? `, ${place(p.rank)}` : ''}`) };
  }
  if (play.label !== seen.round) {
    return { title: `${play.label} is up`, lines: players.flatMap((p) => {
      const r = pairingOf(play, p);
      return !r ? [] : [r.opp ? `${who(p)} vs ${r.opp}${r.table != null ? ` · table ${r.table}` : ''}` : `${who(p)}: bye`];
    }) };
  }
  const had = new Set(seen.results);
  const lines = players.flatMap((p) => p.rounds.filter((r) => r.result && r.opp && !had.has(`${r.label}/${p.name}`))
    .map((r) => `${who(p)} ${SAID[r.result]} ${r.opp}${r.games ? ` ${gamesText(r.games)}` : ''}`));
  return lines.length ? { title: `${play.label} result${lines.length > 1 ? 's' : ''}`, lines } : null;
}
