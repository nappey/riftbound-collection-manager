// Upcoming events teammates are signed up for, as the site's server found them
// (functions/events.js, utils/playRiftbound.js).
import { KEEP_MS, TEAM, teammateName } from './playRiftbound.js';
import { fold } from './search.js';

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const count = (v) => (Number.isInteger(v) && v >= 0 && v < 100000 ? v : null);
const page = (v) => { try { return new URL(v).protocol === 'https:' ? v : null; } catch { return null; } };

/**
 * The server's answer, cleaned: event names and venues are typed in by organizers.
 * myName: your Discord name, which marks you if you play under the same one.
 */
export function cleanTeamEvents(data, myName = '') {
  const me = fold(teammateName(myName, TEAM) ?? myName);
  return (Array.isArray(data?.events) ? data.events : []).slice(0, 200).flatMap((e) => {
    const id = text(e?.id, 80), startsAt = Date.parse(e?.startsAt);
    if (!id || !Number.isFinite(startsAt)) return [];
    const players = (Array.isArray(e.players) ? e.players : []).slice(0, 60)
      .map((p) => text(p, 40)).filter(Boolean).map((name) => ({ name, you: !!me && fold(name) === me }))
      .sort((a, b) => b.you - a.you);
    return [{
      id, startsAt, players, name: text(e.name, 120) || 'Event', url: page(e.url),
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
