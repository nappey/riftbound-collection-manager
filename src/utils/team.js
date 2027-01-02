import { cardTarget, isPlaysetEligible, ownedTotal } from './analysis';
import { deckWants } from './deckPlanner';

// What team members can do for each other. A person is { id, name, avatar,
// collection, foil, lf, uft } (App's `people`, and you in the same shape).

/** Copies someone holds of one printing, whatever the finish. */
export const heldOf = (card, p) => (p.collection?.[card.id] ?? 0) + (p.foil?.[card.id] ?? 0);

/** Copies they can let go: beyond their playset, or at least one if it's marked Up For Trade. */
export function spareOf(card, p) {
  const held = heldOf(card, p);
  if (!held) return 0;
  const extra = Math.max(0, ownedTotal(card, p.collection ?? {}, p.foil ?? {}) - cardTarget(card));
  return p.uft?.[card.id] ? Math.max(1, extra) : extra;
}

/**
 * What `from` could give `to` → { wanted, gaps }, each [{ card, n }].
 * `wanted` is on their looking-for list; `gaps` would fill a playset they
 * haven't finished (and isn't already in `wanted`). `n` is never more than is spare.
 */
export function swapsFor(from, to, cards) {
  const wanted = [], gaps = [];
  for (const card of cards) {
    const spare = spareOf(card, from);
    if (!spare) continue;
    const short = cardTarget(card) - ownedTotal(card, to.collection ?? {}, to.foil ?? {});
    if (to.lf?.[card.id]) wanted.push({ card, n: short > 0 ? Math.min(spare, short) : 1 });
    else if (short > 0 && isPlaysetEligible(card)) gaps.push({ card, n: Math.min(spare, short) });
  }
  return { wanted, gaps };
}

/**
 * Every card anyone is looking for → [{ card, wantedBy: [person], spare: [{ person, n }] }].
 * Cards you can help with come first, then ones a teammate can, then the most wanted.
 */
export function wantedBoard(people, cardById, myId) {
  const rows = new Map();
  for (const p of people) {
    for (const [id, on] of Object.entries(p.lf ?? {})) {
      const card = on && cardById.get(id);
      if (!card) continue;
      if (!rows.has(id)) rows.set(id, { card, wantedBy: [], spare: [] });
      rows.get(id).wantedBy.push(p);
    }
  }
  const list = [...rows.values()];
  for (const r of list) {
    const wants = new Set(r.wantedBy.map((p) => p.id));
    r.spare = people.filter((p) => !wants.has(p.id)).map((person) => ({ person, n: spareOf(r.card, person) }))
      .filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
    r.youCanHelp = r.spare.some((s) => s.person.id === myId);
    r.forYou = wants.has(myId);
  }
  return list.sort((a, b) => b.youCanHelp - a.youCanHelp || (b.spare.length > 0) - (a.spare.length > 0)
    || b.wantedBy.length - a.wantedBy.length || a.card.name.localeCompare(b.card.name));
}

/**
 * Who could lend the cards a deck still needs. Any printing will do, since it's
 * for playing. → { short, rows, lenders, missing }
 *   rows:    [{ card, need, have, short, holders: [{ person, total, spare }] }]
 *   lenders: [{ person, n, cards: [{ card, n, spare, others: [person] }] }], the fewest people first
 *            asked for the most; `spare` is how many of the `n` they can let go
 *   missing: [{ card, n }] the team can't cover
 * `onlySpare` leaves out copies someone may be using themselves.
 */
export function borrowPlan(deck, me, people, cardById, printingsFor, { onlySpare = false } = {}) {
  const legends = deck.legendIds?.length ? deck.legendIds : [deck.legendId];
  const wants = new Map(); // printings of one card count together
  for (const [id, qty] of Object.entries(deckWants(deck, legends).cards)) {
    const card = cardById.get(id);
    if (!card) continue;
    const printings = printingsFor(card);
    const key = printings[0]?.id ?? id;
    const w = wants.get(key) ?? { card, need: 0, printings };
    w.need += qty;
    wants.set(key, w);
  }
  const sum = (list, fn) => list.reduce((n, x) => n + fn(x), 0);
  const rows = [];
  for (const { card, need, printings } of wants.values()) {
    const have = sum(printings, (c) => heldOf(c, me));
    if (have >= need) continue;
    const holders = people.map((person) => ({
      person, total: sum(printings, (c) => heldOf(c, person)), spare: sum(printings, (c) => spareOf(c, person)),
    })).filter((h) => (onlySpare ? h.spare : h.total) > 0);
    rows.push({ card, need, have, short: need - have, holders });
  }

  // Ask whoever covers the most of what's left, then repeat with the rest.
  const left = new Map(rows.map((r) => [r, r.short]));
  const can = (r, id) => {
    const h = r.holders.find((x) => x.person.id === id);
    return h ? Math.min(left.get(r), onlySpare ? h.spare : h.total) : 0;
  };
  const spareIn = (r, id) => Math.min(can(r, id), r.holders.find((x) => x.person.id === id)?.spare ?? 0);
  const lenders = [];
  const waiting = new Map(people.map((p) => [p.id, p]));
  while (waiting.size) {
    const best = [...waiting.values()]
      .map((person) => ({ person, n: sum(rows, (r) => can(r, person.id)), spare: sum(rows, (r) => spareIn(r, person.id)) }))
      .sort((a, b) => b.n - a.n || b.spare - a.spare || a.person.name.localeCompare(b.person.name))[0];
    if (!best.n) break;
    waiting.delete(best.person.id);
    const cards = [];
    for (const r of rows) {
      const n = can(r, best.person.id);
      if (!n) continue;
      cards.push({ card: r.card, n, spare: spareIn(r, best.person.id), others: r.holders.map((h) => h.person).filter((p) => p.id !== best.person.id) });
      left.set(r, left.get(r) - n);
    }
    lenders.push({ person: best.person, n: best.n, cards });
  }
  return {
    rows, lenders, short: sum(rows, (r) => r.short),
    missing: rows.filter((r) => left.get(r) > 0).map((r) => ({ card: r.card, n: left.get(r) })),
  };
}

/** The plan as a message to paste into Discord. */
export function borrowText(deckName, { lenders, missing }) {
  const lines = (cards) => cards.map((c) => `- ${c.n} ${c.card.name}`);
  return [
    `Cards I need to borrow for ${deckName || 'my deck'}:`,
    ...lenders.flatMap((l) => ['', `${l.person.name}:`, ...lines(l.cards)]),
    ...(missing.length ? ['', 'Still missing:', ...lines(missing)] : []),
  ].join('\n');
}

/** How far someone is through each set → [{ id, total, owned, done }], sets they've started only. */
export function setProgress(p, cards, setOrder) {
  const sets = new Map();
  for (const card of cards) {
    const id = card.set?.set_id;
    if (!id || card.metadata?.alternate_art || !isPlaysetEligible(card)) continue;
    const s = sets.get(id) ?? { id, total: 0, owned: 0, done: 0 };
    const n = ownedTotal(card, p.collection ?? {}, p.foil ?? {});
    s.total++;
    if (n > 0) s.owned++;
    if (n >= cardTarget(card)) s.done++;
    sets.set(id, s);
  }
  const at = (id) => { const i = setOrder.indexOf(id); return i < 0 ? 99 : i; };
  return [...sets.values()].filter((s) => s.owned > 0).sort((a, b) => at(a.id) - at(b.id));
}

/** A comment or card suggestion in one line: what was said, else the cards ("+2 Jinx, −1 Ahri"). */
export function postSummary(post, cardById) {
  if (post.body) return post.body;
  const moves = ['main', 'sideboard'].flatMap((zone) => Object.entries(post.cards?.[zone] ?? {}))
    .map(([id, n]) => `${n > 0 ? '+' : '−'}${Math.abs(n)} ${cardById.get(id)?.name ?? 'a card'}`);
  return moves.length ? `Suggested ${moves.join(', ')}` : 'Left a comment';
}
