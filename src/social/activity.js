// "What's new with your team", worked out in the browser: each friend's
// shared copy is compared with a small summary saved the last time you looked
// at Team → Members. Nothing extra is stored online.
import { ownedTotal } from '../utils/analysis';

const KEY = 'card-manager-friend-activity';
const MAX_ITEMS = 24; // cards listed per change, per friend

function readAll() {
  try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; }
}

// A friend's data for one game → the compact summary we compare against.
export function summarize(friend, gameId, cardById) {
  const g = friend.games?.[gameId] ?? {};
  const counts = {};
  const ids = new Set([...Object.keys(g.collection ?? {}), ...Object.keys(g.foil ?? {})]);
  for (const id of ids) {
    const card = cardById.get(id);
    const n = card ? ownedTotal(card, g.collection ?? {}, g.foil ?? {}) : (g.collection?.[id] ?? 0) + (g.foil?.[id] ?? 0);
    if (n > 0) counts[id] = n;
  }
  const on = (m) => Object.keys(m ?? {}).filter((id) => m[id]);
  const decks = Object.fromEntries((g.decks ?? []).map((d) => [d.id, d.updatedAt ?? 0]));
  return { at: friend.savedAt ?? 0, counts, lf: on(g.lf), uft: on(g.uft), decks };
}

/**
 * Changes per friend since the saved summaries →
 * [{ friend, first, added: [{ id, n }], removed: [{ id, n }], wants: [id], spares: [id], newDecks: [deck], updatedDecks: [deck] }]
 * Friends with nothing new are left out; `first` marks a friend seen for the first time.
 */
export function friendActivity(friends, gameId, cardById) {
  const saved = readAll()[gameId] ?? {};
  const out = [];
  for (const friend of friends) {
    const before = saved[friend.id];
    const now = summarize(friend, gameId, cardById);
    const decks = friend.games?.[gameId]?.decks ?? [];
    if (!before) {
      out.push({ friend, first: true, added: [], removed: [], wants: [], spares: [], newDecks: decks, updatedDecks: [] });
      continue;
    }
    if (now.at <= before.at) continue;
    const added = [], removed = [];
    for (const [id, n] of Object.entries(now.counts)) {
      const was = before.counts[id] ?? 0;
      if (n > was) added.push({ id, n: n - was });
    }
    for (const [id, was] of Object.entries(before.counts)) {
      const n = now.counts[id] ?? 0;
      if (n < was) removed.push({ id, n: was - n });
    }
    const wants = now.lf.filter((id) => !before.lf.includes(id));
    const spares = now.uft.filter((id) => !before.uft.includes(id));
    const newDecks = decks.filter((d) => !(d.id in before.decks));
    const updatedDecks = decks.filter((d) => d.id in before.decks && (d.updatedAt ?? 0) > before.decks[d.id]);
    if (added.length || removed.length || wants.length || spares.length || newDecks.length || updatedDecks.length) {
      const top = (list) => list.sort((a, b) => b.n - a.n).slice(0, MAX_ITEMS);
      out.push({
        friend, first: false,
        added: top(added), addedKinds: added.length, addedTotal: added.reduce((s, a) => s + a.n, 0),
        removed: top(removed), removedTotal: removed.reduce((s, a) => s + a.n, 0),
        wants: wants.slice(0, MAX_ITEMS), spares: spares.slice(0, MAX_ITEMS), wantsTotal: wants.length, sparesTotal: spares.length, newDecks, updatedDecks,
      });
    }
  }
  return out.sort((a, b) => (b.friend.savedAt ?? 0) - (a.friend.savedAt ?? 0));
}

/** Remember everyone's current state, so the next visit shows only newer changes. */
export function markSeen(friends, gameId, cardById) {
  const all = readAll();
  all[gameId] = Object.fromEntries(friends.map((f) => [f.id, summarize(f, gameId, cardById)]));
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* storage full — activity just repeats */ }
}

