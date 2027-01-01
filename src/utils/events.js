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
