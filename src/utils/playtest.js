// Sample hands and draw odds for the playtest window.

/** Fisher–Yates shuffle (returns a new array). */
export function shuffle(arr, rand = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A main-deck map → one entry per physical copy. */
export function expandDeck(main, keep = () => true) {
  const out = [];
  for (const [id, q] of Object.entries(main || {})) {
    if (!keep(id)) continue;
    for (let i = 0; i < q; i++) out.push(id);
  }
  return out;
}

/** P(at least one of `hits` copies in `draws` cards from a `pop`-card deck). */
export function atLeastOne(pop, hits, draws) {
  if (hits <= 0 || pop <= 0 || draws <= 0) return 0;
  const n = Math.min(draws, pop);
  if (pop - hits < n) return 1;
  let miss = 1;
  for (let i = 0; i < n; i++) miss *= (pop - hits - i) / (pop - i);
  return 1 - miss;
}

/** Cards seen by the start of turn `t` (1-based), without a mulligan. */
export const seenBy = (rules, t, onPlay = true) =>
  rules.hand + Math.max(0, (onPlay ? t - 1 : t)) * rules.draw;

/** The cards a list starts with in its deck: main minus non-deck types and the chosen champion. */
export function playtestPool(list, cardById, typeOf, skipTypes = []) {
  const main = { ...(list?.main || {}) };
  if (list?.championId && main[list.championId]) main[list.championId] -= 1;
  return expandDeck(main, (id) => {
    const c = cardById.get(id);
    return !!c && !skipTypes.includes(typeOf(c));
  });
}
