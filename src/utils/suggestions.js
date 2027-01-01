import { adjustNodeCard, nodeList, withVersion } from './deckBuilds';
import { isBattlefield } from './playset';
import { nextQty } from './deckRules';

// Card suggestions on a shared deck: { main: { cardId: change }, sideboard: {…} },
// where a change is copies to add (+2) or cut (-1).

export const SUGGEST_ZONES = ['main', 'sideboard'];
export const MAX_SUGGESTED = 40;

/** May a deck with these legends run the card at all? */
export function canSuggest(card, identityCards, R) {
  return !!card && card.classification?.type !== 'Legend' && !R.libraryExclude?.(card) && R.libraryFilter(card, identityCards);
}

const battlefields = (main, cardById) => Object.entries(main ?? {})
  .reduce((n, [id, q]) => { const c = cardById.get(id); return c && isBattlefield(c) ? n + q : n; }, 0);

/**
 * A suggestion checked against a list as it is now, which may have moved on
 * since. → [{ zone, card, want, fits }], cuts first: `fits` is how much of the
 * change still applies within the copy, sideboard and battlefield limits.
 * Cards this device doesn't know are left out.
 */
export function suggestionRows(list, changes, { R, cardById, identityCards }) {
  const now = { main: { ...list?.main }, sideboard: { ...list?.sideboard } };
  const rows = [];
  const all = SUGGEST_ZONES.flatMap((zone) => Object.entries(changes?.[zone] ?? {}).map(([id, want]) => ({ zone, id, want })));
  for (const { zone, id, want } of all.sort((a, b) => (a.want > 0) - (b.want > 0))) {
    const card = cardById.get(id);
    if (!card) continue;
    const have = now[zone][id] ?? 0;
    let to = nextQty(now[zone], zone, card, want, R);
    if (want > 0) {
      if (!canSuggest(card, identityCards, R)) to = have;
      if (zone === 'main' && R.hasBattlefields && isBattlefield(card)) {
        to = Math.min(to, have + Math.max(0, R.battlefieldTarget - battlefields(now.main, cardById)));
      }
    }
    if (to > 0) now[zone][id] = to; else delete now[zone][id];
    rows.push({ zone, card, want, fits: to - have });
  }
  return rows;
}

/**
 * Apply the part that fits to a deck: to build `nodeId`, or to the deck's own
 * list without one. A build keeps its old list as a version, so it can be undone.
 */
export function applySuggestion(deck, nodeId, rows, label = '') {
  const real = rows.filter((r) => r.fits);
  if (!real.length) return deck;
  const node = nodeId ? deck.builds?.nodes.find((n) => n.id === nodeId && n.kind !== 'note') : null;
  if (nodeId && !node) return deck;
  let next = deck;
  if (node) {
    const saved = withVersion(node, nodeList(deck, node), label);
    next = { ...deck, builds: { ...deck.builds, nodes: deck.builds.nodes.map((n) => (n.id === nodeId ? saved : n)) } };
  }
  for (const { zone, card, fits } of real) {
    if (node) next = adjustNodeCard(next, nodeId, zone, card.id, fits, 99);
    else {
      const map = { ...next[zone] };
      const to = (map[card.id] ?? 0) + fits;
      if (to > 0) map[card.id] = to; else delete map[card.id];
      next = { ...next, [zone]: map };
    }
  }
  // A cut champion can't stay the chosen one.
  if (next.championId && !next.main?.[next.championId]) next = { ...next, championId: null };
  if (node && next.builds.activeId !== nodeId) {
    next = { ...next, builds: { ...next.builds, nodes: next.builds.nodes.map((n) => (
      n.id === nodeId && n.list?.championId && !n.list.main?.[n.list.championId] ? { ...n, list: { ...n.list, championId: null } } : n)) } };
  }
  return next;
}

/** "+2 Blazing Scorcher, −1 Cleave (sideboard)" */
export const changesText = (rows, key = 'fits') => rows.filter((r) => r[key])
  .map((r) => `${r[key] > 0 ? '+' : '−'}${Math.abs(r[key])} ${r.card.name}${r.zone === 'sideboard' ? ' (sideboard)' : ''}`).join(', ');

/** The deck with build `id` loaded into its zones, for copying someone's deck from the build you were looking at. */
export function withBuildLoaded(deck, id) {
  const b = deck.builds;
  const target = b?.nodes.find((n) => n.id === id);
  if (!target || b.activeId === id) return deck;
  const list = nodeList(deck, target);
  return {
    ...deck, main: list.main, sideboard: list.sideboard, bench: list.bench, runes: list.runes, championId: list.championId,
    builds: { activeId: id, nodes: b.nodes.map((n) => (n.id === b.activeId ? { ...n, list: nodeList(deck, n) } : n)) },
  };
}
