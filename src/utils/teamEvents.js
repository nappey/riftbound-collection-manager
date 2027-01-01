// Upcoming events teammates are signed up for, as the site's server found them
// (functions/events.js, utils/playRiftbound.js).
import { TEAM, teammateName } from './playRiftbound.js';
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
