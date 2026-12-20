// Side-by-side differences between any two lists.

const sum = (m) => Object.values(m || {}).reduce((n, q) => n + q, 0);

/**
 * Two { cardId: qty } maps → { onlyA, onlyB, shared, a, b }.
 *   onlyA / onlyB: [[id, extra copies]] — what one list plays beyond the other
 *   shared:        [[id, copies both play]]
 *   a / b:         total copies
 * A card at 3 copies against 1 counts as 1 shared and 2 only on that side.
 */
export function compareZone(a, b) {
  const onlyA = [], onlyB = [], shared = [];
  for (const id of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    const x = a?.[id] ?? 0, y = b?.[id] ?? 0;
    if (Math.min(x, y) > 0) shared.push([id, Math.min(x, y)]);
    if (x > y) onlyA.push([id, x - y]);
    if (y > x) onlyB.push([id, y - x]);
  }
  return { onlyA, onlyB, shared, a: sum(a), b: sum(b) };
}

/** Average cost of a zone map, over cards that have one (null if none do). */
export function averageCost(map, costOf) {
  let total = 0, n = 0;
  for (const [id, q] of Object.entries(map || {})) {
    const c = costOf(id);
    if (c == null) continue;
    total += c * q; n += q;
  }
  return n ? total / n : null;
}
