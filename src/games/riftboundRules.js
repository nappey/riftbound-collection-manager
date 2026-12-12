// Riftbound card rules — leaf module (no imports) so the card-only helpers in
// utils/ can dispatch here without creating an import cycle with the full
// game config. Every function takes a card in the riftcodex-like shape.

export const SETS = [
  { id: 'OGN', label: 'Origins',               short: 'OGN' },
  { id: 'OGS', label: 'Proving Grounds',       short: 'OGS', promo: true },
  { id: 'SFD', label: 'Spiritforged',          short: 'SFD' },
  { id: 'UNL', label: 'Unleashed',             short: 'UNL' },
  { id: 'VEN', label: 'Vendetta',              short: 'VEN' },
  { id: 'RAD', label: 'Radiance',              short: 'RAD' },
  { id: 'OPP', label: 'Organized Play Promos', short: 'OP Promo', promo: true, fold: true },
  { id: 'PR',  label: 'Promotional Cards',     short: 'Promo',    promo: true, fold: true },
  { id: 'JDG', label: 'Judge Promos',          short: 'Judge',    promo: true, fold: true },
  { id: 'RWB', label: 'Worlds Bundle 2025',    short: 'Worlds',   promo: true, fold: true },
  // Bundles and collaborations, filled in from TCGplayer (see riftboundData.js).
  { id: 'GRFT', label: 'Gift of the Rift Bundle',          short: 'Gift of the Rift', promo: true, fold: true },
  { id: 'T1W',  label: 'T1 2025 Worlds Champion Bundles',  short: 'T1 Worlds',        promo: true, fold: true },
  { id: 'KDA',  label: 'K/DA Couture Collection',          short: 'K/DA',             promo: true, fold: true },
  { id: 'SGN',  label: 'Secret Garden',                    short: 'Secret Garden',    promo: true, fold: true },
];

export const PROMO_FOLD_SETS = new Set(SETS.filter(s => s.fold).map(s => s.id));
export const PROMO_SHORT = Object.fromEntries(SETS.filter(s => s.fold).map(s => [s.id, s.short]));

// A full rune deck runs 12 of a rune, so a rune "playset" is 12 (not 3).
export const RUNE_PLAYSET = 12;

// Rare, Showcase/Epic, Promo, and Alt Art cards have no unfoiled printing
const FOIL_RARITIES = new Set(['rare', 'showcase', 'epic', 'promo']);

export function isAlwaysFoil(card) {
  const rarity = card.classification?.rarity?.toLowerCase() ?? '';
  return card.metadata?.alternate_art === true || FOIL_RARITIES.has(rarity);
}

// Legends and Battlefields are singleton cards — you only care about having one
export function isSingleton(card) {
  const t = card.classification?.type;
  return t === 'Legend' || t === 'Battlefield';
}

export function isBattlefield(card) {
  return card.classification?.type === 'Battlefield';
}

// How many copies make a "playset" for this card: 1 for singletons
// (Legends/Battlefields), 12 for Runes, otherwise the standard 3.
export function playsetTarget(card) {
  if (isSingleton(card)) return 1;
  if (card?.classification?.type === 'Rune') return RUNE_PLAYSET;
  return 3;
}

// A card counts toward set completion / playset math if it's a real,
// stand-alone card (not a Rune, not a folded promo reprint).
export function isPlaysetEligible(card) {
  return card.classification?.type !== 'Rune' && !PROMO_FOLD_SETS.has(card.set?.set_id);
}

// A card is often printed more than once: an Alternate Art or Signature version
// in its own set, a Metal / Overnumbered premium, or a promo reprint in a later
// set. Strip the variant suffix and every printing of a card shares a name.
export const VARIANT_SUFFIX =
  /\s*\((Alternate Art|Overnumbered|Signature|Special Art|Metal|Starter|Ultimate|Launch Exclusive|GG EZ)\)\s*$/i;

// Champion names are "Name - Title" in most sets but "Name, Title" in Vendetta
// ("Ahri, Inquisitive" is a reprint of "Ahri - Inquisitive"). Champions only:
// other cards can have a comma in their real name ("Allay, Eager Admirer").
const CHAMPION_COMMA = /^([^,]+),\s+/;

/** Gameplay identity of a printing — its name minus any variant suffix. */
export function printingKey(card) {
  // Promo printings added from TCGplayer carry their base card's name, since
  // their own ("…(Metal) (Prize Wall)") has suffixes VARIANT_SUFFIX doesn't know.
  if (card?.metadata?.base_name) return card.metadata.base_name.toLowerCase();
  let name = (card?.name ?? '').replace(VARIANT_SUFFIX, '').trim();
  if (card?.classification?.supertype === 'Champion') name = name.replace(CHAMPION_COMMA, '$1 - ');
  return name.toLowerCase();
}

/** Short label for a printing's art: 'Alternate Art', 'Judge', 'Standard'… */
export function printingLabel(card) {
  if (card?.metadata?.printing_label) return card.metadata.printing_label;
  const suffix = card?.name?.match(VARIANT_SUFFIX);
  // Runes are reprinted with new art in nearly every set (plus curated local
  // art in utils/runeArt), so the set is what tells their printings apart.
  if (card?.classification?.type === 'Rune') {
    if (card.metadata?.printing_label) return card.metadata.printing_label;
    // riftcodex's OPP runes are the Origins Nexus Night promos (TCGplayer: 042b/298…).
    if (card.set?.set_id === 'OPP') return 'Origins · Nexus Night';
    const set = SETS.find(s => s.id === card.set?.set_id);
    const setName = set ? (set.fold ? set.short : set.label) : (card.set?.label ?? 'Rune');
    return suffix ? `${setName} · ${suffix[1] === 'Alternate Art' ? 'Showcase' : suffix[1]}` : setName;
  }
  if (suffix) return suffix[1];
  const setId = card?.set?.set_id;
  if (PROMO_FOLD_SETS.has(setId)) return PROMO_SHORT[setId] ?? 'Promo';
  return 'Standard';
}

// Canonical printing sorts first: a plain name beats a variant suffix, a base
// set beats a promo reprint, and a printing with art beats one without. Ties
// go to the earliest set, so a card reprinted under the same plain name (every
// rune is) keeps a stable canonical printing — decks key their art choice to it.
const SET_INDEX = Object.fromEntries(SETS.map((s, i) => [s.id, i]));
export function printingRank(card) {
  return (VARIANT_SUFFIX.test(card.name ?? '') || (card.metadata?.synthetic && card.metadata?.alternate_art) ? 4 : 0)
    + (PROMO_FOLD_SETS.has(card.set?.set_id) ? 2 : 0)
    + (card.media?.image_url ? 0 : 1)
    + (SET_INDEX[card.set?.set_id] ?? 99) / 1000;
}
