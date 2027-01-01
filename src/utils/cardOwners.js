import { cardTarget, ownedTotal } from './analysis';

// Who else has a card: teammates on the website, sync-folder friends in the
// desktop app. Counts every printing, so someone with only the foil Alternate
// Art still shows up on the regular card.

const NONE = {};

/**
 * `people`: [{ id, name, avatar?, collection, foil, lf, uft }], card ids already current.
 * → { owners: [{ id, name, avatar, total, printings: [{ card, normal, foil }], spare, uft }], wantedBy: [{ id, name }] }
 * Owners with the most copies come first.
 */
export function cardOwners(people, printings) {
  const owners = [];
  const wantedBy = [];
  for (const p of people) {
    const { collection = NONE, foil = NONE, lf = NONE, uft = NONE } = p;
    const rows = [];
    let total = 0, spare = 0;
    for (const card of printings) {
      const n = collection[card.id] ?? 0;
      const f = foil[card.id] ?? 0;
      if (n + f <= 0) continue;
      rows.push({ card, normal: n, foil: f });
      total += n + f;
      spare += Math.max(0, ownedTotal(card, collection, foil) - cardTarget(card));
    }
    if (total > 0) owners.push({ id: p.id, name: p.name, avatar: p.avatar ?? null, total, printings: rows, spare, uft: rows.some((r) => uft[r.card.id]) });
    if (printings.some((c) => lf[c.id])) wantedBy.push({ id: p.id, name: p.name });
  }
  owners.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  return { owners, wantedBy };
}
