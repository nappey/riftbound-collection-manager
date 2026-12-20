import { rulesFor } from '../games/rules';

// A card is often printed more than once: an Alternate Art or Signature version
// in its own set, a Metal / Overnumbered premium, a promo reprint in a later
// set. The API serves every
// printing as its own card with its own id, so any grid built straight off
// `allCards` shows the same card three or four times.
//
// Each game defines what identifies a card across printings (Riftbound: the
// name minus any variant suffix) and which
// printing is canonical — see games/*Rules.js.

/** Gameplay identity of a printing. */
export function printingKey(card) {
  return rulesFor(card).printingKey(card);
}

/** Which printing a card is: 'Origins', 'Origins · Alternate Art', 'Unleashed · Judge'… */
export function printingLabel(card) {
  return rulesFor(card).printingLabel(card);
}

/** A reprint from a promo set (Organized Play, Judge, bundles…). */
export function isPromo(card) {
  return rulesFor(card).PROMO_FOLD_SETS.has(card?.set?.set_id);
}

/** Showing the regular card's picture because this printing has no photo yet. */
export function isStandInArt(card) {
  return !!card?.metadata?.art_stand_in && !card._customArt;
}

/**
 * Which promos belong on which card's tile. → Map<cardId, promos[]>
 * A promo goes with the plain card of the set it was printed from, else with
 * the card's earliest plain printing; premium versions don't repeat it.
 */
export function promosByCard(cards, promoSets) {
  const plain = new Map(); // gameplay identity → plain, non-promo printings
  const byNumber = new Map();
  const promos = [];
  for (const card of cards) {
    if (card.classification?.type === 'Rune') continue;
    if (promoSets.has(card.set?.set_id)) promos.push(card);
    else if (!card.metadata?.alternate_art) {
      const key = printingKey(card);
      if (!plain.has(key)) plain.set(key, []);
      plain.get(key).push(card);
      byNumber.set(`${card.set?.set_id}|${card.collector_number}`, card);
    }
  }
  const map = new Map();
  for (const promo of promos) {
    const rules = rulesFor(promo);
    const origin = rules.originSetId(promo);
    let bases = plain.get(printingKey(promo));
    if (!bases) {
      // Proving Grounds names some cards differently ("Dark Child - Starter" is
      // the promo "Annie - Dark Child"): same number, and part of the name.
      const numbered = byNumber.get(`${origin}|${promo.collector_number}`);
      const parts = new Set(printingKey(promo).split(' - '));
      if (!numbered || !printingKey(numbered).split(' - ').some((p) => parts.has(p))) continue;
      bases = [numbered];
    }
    const inSet = bases.filter((c) => c.set?.set_id === origin);
    const pool = inSet.length ? inSet : bases;
    const base = pool.find((c) => c.collector_number === promo.collector_number && inSet.length)
      ?? [...pool].sort((a, b) => rules.printingRank(a) - rules.printingRank(b))[0];
    if (!map.has(base.id)) map.set(base.id, []);
    map.get(base.id).push(promo);
  }
  return map;
}

/** Every printing to list for a card: its own group plus the promos on its tile. */
export function printingsOf(card, index, promoMap) {
  const base = [...promoMap].find(([, promos]) => promos.some((p) => p.id === card.id))?.[0] ?? card.id;
  const group = index.get(base)?.printings ?? [card];
  const all = [...group, ...group.flatMap((c) => promoMap.get(c.id) ?? [])];
  return [...new Map(all.map((c) => [c.id, c])).values()];
}

/**
 * Index every printing by card id.
 * → Map<cardId, { base, printings }>, where `printings` holds every printing of
 *   that card (canonical first) and `base` is the one a grid should show. Every
 *   printing in a group maps to the same entry, so a lookup by a variant's id
 *   finds the group just as well as a lookup by the base's.
 */
export function indexPrintings(cards) {
  const byKey = new Map();
  for (const card of cards) {
    const key = printingKey(card);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(card);
  }

  const index = new Map();
  for (const printings of byKey.values()) {
    const rank = rulesFor(printings[0]).printingRank;
    printings.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    const entry = { base: printings[0], printings };
    for (const card of printings) index.set(card.id, entry);
  }
  return index;
}
