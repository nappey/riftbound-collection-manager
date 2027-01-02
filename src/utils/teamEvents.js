// Upcoming events teammates are signed up for, as the site's server found them
// (functions/events.js, utils/playRiftbound.js).
import { KEEP_MS, TEAM, teammateName } from './playRiftbound.js';
import { cleanPlay, pairingOf } from './eventRounds.js';
import { fold } from './search.js';

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const count = (v) => (Number.isInteger(v) && v >= 0 && v < 100000 ? v : null);
const page = (v) => { try { return new URL(v).protocol === 'https:' ? v : null; } catch { return null; } };

/** A Discord name as PlayRiftbound would have it, for comparing. */
const playsAs = (name) => fold(teammateName(name, TEAM) ?? name);

/**
 * The server's answer, cleaned: event names and venues are typed in by organizers.
 * myName: your Discord name, which marks you if you play under the same one.
 */
export function cleanTeamEvents(data, myName = '') {
  const me = playsAs(myName);
  return (Array.isArray(data?.events) ? data.events : []).slice(0, 200).flatMap((e) => {
    const id = text(e?.id, 80), startsAt = Date.parse(e?.startsAt);
    if (!id || !Number.isFinite(startsAt)) return [];
    const players = (Array.isArray(e.players) ? e.players : []).slice(0, 60)
      .map((p) => text(p, 40)).filter(Boolean).map((name) => ({ name, you: !!me && fold(name) === me }))
      .sort((a, b) => b.you - a.you);
    const play = cleanPlay(e.play);
    if (play) play.players = play.players.map((p) => ({ ...p, you: !!me && fold(p.name) === me }));
    return [{
      id, startsAt, players, ...(play ? { play } : {}), name: text(e.name, 120) || 'Event', url: page(e.url),
      venue: text(e.venue, 120), registered: count(e.registered), capacity: count(e.capacity), nexus: e.nexus === true, you: players.some((p) => p.you),
    }];
  }).sort((a, b) => a.startsAt - b.startsAt);
}

export const MAX_ADDED = 10; // events one person can add by link

/** Events someone added by link, as they're stored. Teammates' come from other browsers, so nothing else gets through. */
export const cleanAdded = (list) => (Array.isArray(list) ? list : []).slice(0, MAX_ADDED)
  .filter((e) => /^\d{6,25}$/.test(e?.id) && Number.isFinite(Date.parse(e.startsAt)))
  .map((e) => ({
    id: String(e.id), startsAt: text(e.startsAt, 40), name: text(e.name, 120), venue: text(e.venue, 120),
    url: `https://playriftbound.com/en-US/events/${e.id}`, registered: count(e.registered), capacity: count(e.capacity),
    nexus: e.nexus === true, players: (Array.isArray(e.players) ? e.players : []).slice(0, 60).map((p) => text(p, 40)).filter(Boolean),
  }));

/**
 * The team's list with the events people added by link, each shown once with
 * who added it: added (by you) and addedBy (teammates' names).
 * lists: [{ by: name, or null for you, events }]. They drop off KEEP_MS after they start.
 */
export function withAdded(events, lists, now) {
  const all = new Map(events.map((e) => [e.id, e]));
  for (const { by, events: more } of lists) {
    for (const e of more) {
      if (now - e.startsAt >= KEEP_MS) continue;
      const have = all.get(e.id) ?? e;
      all.set(e.id, by === null ? { ...have, added: true } : { ...have, addedBy: [...(have.addedBy ?? []), by] });
    }
  }
  return [...all.values()].sort((a, b) => a.startsAt - b.startsAt);
}

/** The list with how everyone's doing filled in, and events the search has dropped since they started put back. */
export function withPlay(events, started, now) {
  const all = new Map(events.map((e) => [e.id, e]));
  for (const s of started) {
    const have = all.get(s.id);
    if (have) all.set(s.id, { ...have, play: s.play ?? have.play });
    else if (now - s.startsAt < KEEP_MS || s.play?.live) all.set(s.id, s);
  }
  return [...all.values()].sort((a, b) => a.startsAt - b.startsAt);
}

/** Worth asking about every minute: it has started and nobody has closed it. */
export const isUnderWay = (e, now) => e.startsAt <= now && (e.play?.live || (!e.play?.over && now - e.startsAt < KEEP_MS));

/**
 * Finished events from PlayRiftbound as results (see teamResults() in events.js), newest first, added to the ones
 * people tracked here. Somebody's own record of the same event wins, since it has the legends.
 * tracked: teamResults(). people: [{ id, name, avatar }], to recognise teammates.
 */
export function withFetched(tracked, started, people) {
  const known = new Map(people.map((p) => [playsAs(p.name), p]));
  const have = new Set(tracked.filter((r) => r.event.teamId).map((r) => `${r.event.teamId}/${playsAs(r.person.name)}`));
  const rows = started.filter((e) => e.play && !e.play.live).flatMap((e) => e.play.players
    .filter((p) => p.rounds.some((r) => r.result) && !have.has(`${e.id}/${fold(p.name)}`))
    .map((p) => ({
      person: known.get(fold(p.name)) ?? { id: null, name: p.name, avatar: null },
      event: { id: e.id, name: e.name, ts: e.startsAt, legendId: null, rounds: p.rounds.filter((r) => r.result).map((r) => ({ opp: null, name: r.opp ?? 'Bye', label: r.label, result: r.result, games: r.games })) },
      w: p.w, l: p.l, d: p.d, n: p.w + p.l + p.d, rank: p.rank,
    })));
  return [...tracked, ...rows].sort((a, b) => b.event.ts - a.event.ts);
}

/** Who someone is playing right now, going by their Discord name → { label, opp, table, result, games } or null. */
export function pairingNow(events, name) {
  for (const { play } of events) {
    const player = play?.live && play.players.find((p) => fold(p.name) === playsAs(name));
    if (player) return pairingOf(play, player);
  }
  return null;
}

const dayOf = (t) => new Date(t).toDateString();

/** Grouped by day, in the reader's time zone: [{ label, events }]. */
export function eventDays(events, now) {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const days = new Map();
  for (const e of events) {
    const key = dayOf(e.startsAt);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(e);
  }
  return [...days].map(([key, list]) => {
    const date = new Date(list[0].startsAt).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
    return { key, label: key === dayOf(now) ? `Today · ${date}` : key === tomorrow.toDateString() ? `Tomorrow · ${date}` : date, events: list };
  });
}

/** Can you start scoring it yet? On the day, or once it's within 12 hours. */
export const canStart = (e, now) => dayOf(e.startsAt) === dayOf(now) || (e.startsAt > now && e.startsAt - now < 12 * 3600 * 1000);
