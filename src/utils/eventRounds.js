// How teammates are doing at an event, round by round, from PlayRiftbound's own
// record of it (see playRiftbound.js). Runs on the site's server; cleanPlay()
// runs in the browser.

const HOUR = 3600 * 1000;
/** With no new round for this long, an event the organizer never closed isn't live any more. */
export const QUIET_MS = 5 * HOUR;

const isFinal = (r) => /^(FINALIZED|COMPLETED?)$/.test(r.status ?? '');
const RESULT = { WIN: 'W', LOSS: 'L', TIE: 'D', DRAW: 'D' };
const outcomeOf = (x, id) => RESULT[x.teamOutcomes?.find((o) => o.esportsTeamId === id)?.outcome] ?? null;
const cutLabel = (size) => (size <= 2 ? 'Final' : size <= 4 ? 'Semifinals' : `Top ${2 ** Math.ceil(Math.log2(size))}`);
const plansCut = (t) => !!t.config?.finalBracketStage || /ELIM/i.test(t.config?.structure ?? '');

/** Every round in order, numbered through the whole event; a bracket's are named by how many are left. */
function allRounds(t) {
  const out = [];
  let before = 0;
  (t.stages ?? []).forEach((stage, i) => {
    const sections = stage.sections ?? [];
    for (const s of sections) {
      const bracket = s.type ? /ELIM/i.test(s.type) : i > 0 && plansCut(t);
      for (const r of [...(s.rounds ?? [])].sort((a, b) => a.roundNumber - b.roundNumber)) {
        const n = before + r.roundNumber, size = (r.matches ?? []).length * 2 + (r.byeTeamIds ?? []).length;
        out.push({ ...r, n, bracket, label: bracket ? cutLabel(size) : `Round ${n}` });
      }
    }
    before += Math.max(0, ...sections.map((s) => s.rounds?.length ?? 0));
  });
  return out;
}

/**
 * nameOf(displayName): a teammate's name, or null for anyone else.
 * → null before pairings are up, else { live, over, label, n, of, startedAt, minutes, players }, each player
 *   { name, w, l, d, rank, dropped, rounds: [{ label, opp, table, result, games }] }
 *   result: 'W' | 'L' | 'D' | null while it's being played; opp: null for a bye; games: 'WLW', from their side.
 */
export function playOf(t, nameOf, now) {
  const rounds = allRounds(t);
  if (!rounds.length) return null;
  const owner = new Map((t.tournamentParticipants ?? []).map((p) => [p.esportsTeamId, p]));
  const people = new Map();
  const shown = (id, match) => match?.teams?.find((x) => x.esportsTeamId === id)?.players?.map((p) => p.displayName).join(' & ')
    || owner.get(id)?.player?.displayName || 'Unknown player';
  const add = (id, match, round) => {
    const name = nameOf(shown(id, match));
    if (!name) return;
    if (!people.has(id)) people.set(id, { name, w: 0, l: 0, d: 0, rank: null, dropped: /DROP/i.test(owner.get(id)?.status ?? ''), rounds: [] });
    const p = people.get(id);
    if (round.result) p[round.result.toLowerCase()] += 1;
    p.rounds.push(round);
  };
  for (const r of rounds) {
    for (const m of r.matches ?? []) {
      const ids = (m.teams ?? []).map((x) => x.esportsTeamId);
      for (const id of ids) {
        const opp = ids.find((x) => x !== id);
        if (!opp && r.bracket && !outcomeOf(m, id)) continue; // who they play isn't known yet
        const games = [...(m.games ?? [])].sort((a, b) => a.number - b.number).map((g) => outcomeOf(g, id)).filter(Boolean).join('');
        add(id, m, opp
          ? { label: r.label, opp: shown(opp, m), table: m.tableNumber ?? null, result: outcomeOf(m, id), games }
          : { label: r.label, opp: null, table: null, result: 'W', games: '' });
      }
    }
    const paired = new Set((r.matches ?? []).flatMap((m) => m.teams.map((x) => x.esportsTeamId)));
    for (const id of r.byeTeamIds ?? []) if (!paired.has(id)) add(id, null, { label: r.label, opp: null, table: null, result: 'W', games: '' });
  }
  const last = rounds.at(-1), planned = t.config?.roundCount ?? 0;
  const moreToCome = plansCut(t) ? !rounds.some((r) => r.bracket) || last.label !== 'Final' : last.n < planned;
  const over = rounds.every(isFinal) && !moreToCome;
  // Places from an earlier round would sit next to a newer record, so only the latest ones count.
  const standings = (over ? rounds.findLast((r) => r.endOfRoundStandings?.length) : last)?.endOfRoundStandings ?? [];
  for (const s of standings) if (people.has(s.esportsTeamId)) people.get(s.esportsTeamId).rank = s.rank;
  const began = Math.max(Date.parse(t.startsAt) || 0, ...rounds.map((r) => Date.parse(r.startedAt) || 0));
  return {
    live: !over && now - began < QUIET_MS, over, label: last.label, n: last.n, of: !last.bracket && planned >= last.n ? planned : null,
    done: isFinal(last), // this round is finished, and the next hasn't been paired
    startedAt: last.startedAt ?? null, minutes: last.roundDuration ?? null,
    players: [...people.values()].sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999) || (b.w * 3 + b.d) - (a.w * 3 + a.d) || a.name.localeCompare(b.name)),
  };
}

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const count = (v, max = 9999) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null);
/** The server's answer, or a copy a teammate's browser saved → only the expected shapes. */
export function cleanPlay(p) {
  if (!p || typeof p !== 'object') return null;
  const at = typeof p.startedAt === 'number' ? p.startedAt : Date.parse(p.startedAt);
  return {
    live: p.live === true && p.over !== true, over: p.over === true, done: p.done === true, label: text(p.label, 20) || 'Round', n: count(p.n, 99) ?? 1, of: count(p.of, 99),
    startedAt: Number.isFinite(at) ? at : null, minutes: count(p.minutes, 600),
    players: (Array.isArray(p.players) ? p.players : []).slice(0, 60).filter((x) => text(x?.name, 40)).map((x) => ({
      name: text(x.name, 40), w: count(x.w, 99) ?? 0, l: count(x.l, 99) ?? 0, d: count(x.d, 99) ?? 0, rank: count(x.rank), dropped: x.dropped === true,
      rounds: (Array.isArray(x.rounds) ? x.rounds : []).slice(0, 30).map((r) => ({
        label: text(r?.label, 20), opp: text(r?.opp, 60) || null, table: count(r?.table), result: ['W', 'L', 'D'].includes(r?.result) ? r.result : null,
        games: /^[WLD]{1,5}$/.test(r?.games) ? r.games : '',
      })),
    })),
  };
}

/** A teammate's pairing in the round being played, or null if they aren't in it. */
export const pairingOf = (play, player) => player.rounds.findLast((r) => r.label === play.label) ?? null;

export const SAID = { W: 'beat', L: 'lost to', D: 'drew with' };
/** 3 → "3rd" */
export const place = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** Minutes left in the round, 0 once time is up, or null without a clock. */
export const minutesLeft = (play, now) => (play.startedAt && play.minutes && !play.done ? Math.max(0, Math.ceil((play.startedAt + play.minutes * 60000 - now) / 60000)) : null);
