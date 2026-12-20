// Planning several decks from one collection: what to buy, which cards decks
// share, and what to move from one to another. A "want" is { id, name, cards:
// { cardId: copies } } — main deck, battlefields, sideboard and legends.

/** A deck's physical cards (the bench is only a parking spot, so it's left out). */
export function deckWants(deck, identityIds = []) {
  const cards = {};
  const add = (id, q) => { if (id && q > 0) cards[id] = (cards[id] ?? 0) + q; };
  for (const z of ['main', 'sideboard']) for (const [id, q] of Object.entries(deck[z] || {})) add(id, q);
  for (const id of identityIds) add(id, 1);
  return { id: deck.id, name: deck.name, cards };
}

/**
 * One row per card the chosen decks need: { id, need, owned, short, decks: [{ id, name, qty }] }.
 * `together` keeps every deck built at once (copies add up); otherwise cards
 * move between decks and only the deck needing most counts.
 */
export function buyList(wants, ownedOf, { together = false } = {}) {
  const rows = new Map();
  for (const w of wants) {
    for (const [id, qty] of Object.entries(w.cards)) {
      const r = rows.get(id) ?? { id, need: 0, decks: [] };
      r.need = together ? r.need + qty : Math.max(r.need, qty);
      r.decks.push({ id: w.id, name: w.name, qty });
      rows.set(id, r);
    }
  }
  return [...rows.values()].map(r => {
    const owned = ownedOf(r.id);
    return { ...r, owned, short: Math.max(0, r.need - owned) };
  });
}

/** Cards that two or more decks need and you don't own enough of for all at once. */
export function contested(wants, ownedOf) {
  return buyList(wants, ownedOf, { together: true })
    .filter(r => r.decks.length > 1 && r.owned < r.need)
    .sort((a, b) => b.decks.length - a.decks.length || b.need - a.need);
}

/** Copies to take out of `from` to build `to`, after using the spares you own. */
export function moveList(from, to, ownedOf) {
  const out = [];
  for (const [id, want] of Object.entries(to.cards)) {
    const there = from.cards[id] ?? 0;
    if (!there) continue;
    const inDeck = Math.min(there, ownedOf(id)); // copies `from` can really hold
    const spare = Math.max(0, ownedOf(id) - inDeck);
    const qty = Math.min(inDeck, Math.max(0, want - spare));
    if (qty > 0) out.push({ id, qty });
  }
  return out;
}
