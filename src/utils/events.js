import { tally } from './matchups';

// Events (a Nexus Night, a regional…). Each one is kept on the deck it's played
// with: deck.events = [{ id, name, ts, endedAt?, teamId? }] (teamId: the team
// event it is, see teamEvents.js), deck.activeEventId, and its
// rounds are that deck's matches with the same eventId. So they sync and back up
// with the decks. These take a deck (or all decks) and return a new one.

export const eventRounds = (deck, id) => (deck?.matches ?? []).filter(m => m.eventId === id);
export const runningEvent = (deck) => (deck?.activeEventId && deck.events?.find(e => e.id === deck.activeEventId)) || null;
const editEvent = (deck, id, patch) => ({ ...deck, events: (deck.events ?? []).map(e => (e.id === id ? { ...e, ...patch } : e)) });

/** Every event across the decks, newest first: { event, deck, rounds, w, l, d, n, running }. */
export function listEvents(decks) {
  return decks.flatMap(deck => (deck.events ?? []).map(event => {
    const rounds = eventRounds(deck, event.id);
    return { event, deck, rounds, ...tally(rounds), running: deck.activeEventId === event.id };
  })).sort((a, b) => (b.event.ts ?? 0) - (a.event.ts ?? 0));
}

export const startEvent = (deck, event) => {
  const d = endEvent(deck, event.ts);
  return { ...d, events: [...(d.events ?? []), event], activeEventId: event.id };
};

/** Close the event under way, if there is one. */
export const endEvent = (deck, now) => (runningEvent(deck)
  ? { ...editEvent(deck, deck.activeEventId, { endedAt: now }), activeEventId: null }
  : { ...deck, activeEventId: null });

/** Carry on with an event that was ended, e.g. by mistake or after day one. */
export const resumeEvent = (deck, id, now) => ({ ...editEvent(endEvent(deck, now), id, { endedAt: undefined }), activeEventId: id });

export const renameEvent = (deck, id, name) => editEvent(deck, id, { name });

/** Remove an event; its matches stay in the deck's history. */
export const deleteEvent = (deck, id) => ({
  ...deck,
  events: (deck.events ?? []).filter(e => e.id !== id),
  activeEventId: deck.activeEventId === id ? null : deck.activeEventId ?? null,
  matches: (deck.matches ?? []).map(m => (m.eventId === id ? { ...m, eventId: undefined, round: undefined } : m)),
});

/**
 * Link an event, and the rounds played in it, to another deck. Builds belong to a
 * deck, so the rounds no longer name one.
 */
export function moveEvent(decks, id, toId, now) {
  const from = decks.find(d => d.events?.some(e => e.id === id));
  const to = decks.find(d => d.id === toId);
  if (!from || !to || from === to) return decks;
  const running = from.activeEventId === id;
  const event = from.events.find(e => e.id === id);
  const rounds = eventRounds(from, id).map(m => ({ ...m, buildId: null }));
  return decks.map(d => {
    if (d === from) {
      return { ...d, updatedAt: now, events: d.events.filter(e => e.id !== id), activeEventId: running ? null : d.activeEventId ?? null, matches: d.matches?.filter(m => m.eventId !== id) ?? [] };
    }
    if (d !== to) return d;
    const base = running ? endEvent(d, now) : d;
    return {
      ...base, updatedAt: now, activeEventId: running ? id : base.activeEventId ?? null,
      events: [...(base.events ?? []), event],
      matches: [...(base.matches ?? []), ...rounds].sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0)),
    };
  });
}

// ── Results the team sees ──────────────────────────────────────
// Every finished event, whether or not its deck is shared: the event, the legend
// played, and each round's opponent and score. Not the deck's name or list, and
// not your notes, which may be about the person you played.

const SHOWN_EVENTS = 30, SHOWN_ROUNDS = 30;
const word = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const cardId = (v) => (typeof v === 'string' && v.length > 0 && v.length <= 64 ? v : null);

export const sharedResults = (decks) => listEvents(Array.isArray(decks) ? decks : [])
  .filter(x => !x.running && x.n > 0).slice(0, SHOWN_EVENTS)
  .map(({ event, deck, rounds }) => ({
    id: event.id, name: event.name, ts: event.ts, legendId: deck.legendIds?.[0] ?? deck.legendId ?? null, ...(event.teamId ? { teamId: event.teamId } : {}),
    rounds: rounds.map(m => ({ opp: m.oppLegendId ?? null, result: m.result, ...(m.games ? { games: m.games } : {}) })),
  }));

/** A teammate's results, as another browser wrote them → only the expected shapes. */
export const cleanResults = (list) => (Array.isArray(list) ? list : []).slice(0, SHOWN_EVENTS)
  .filter(e => cardId(e?.id) && Number.isFinite(e.ts) && Array.isArray(e.rounds))
  .map(e => ({
    id: e.id, name: word(e.name, 120) || 'Event', ts: e.ts, legendId: cardId(e.legendId), ...(cardId(e.teamId) ? { teamId: e.teamId } : {}),
    rounds: e.rounds.slice(0, SHOWN_ROUNDS).filter(r => ['W', 'L', 'D'].includes(r?.result))
      .map(r => ({ opp: cardId(r.opp), result: r.result, ...(/^[WLD]{1,5}$/.test(r.games) ? { games: r.games } : {}) })),
  })).filter(e => e.rounds.length > 0);

/** Everyone's finished events, newest first → [{ person, event, w, l, d, n }]. people: [{ ...person, results }] */
export const teamResults = (people) => people
  .flatMap(person => person.results.map(event => ({ person, event, ...tally(event.rounds) })))
  .sort((a, b) => b.event.ts - a.event.ts);
