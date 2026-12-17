// "Open in RiftAtlas": encode a deck as a Riftbound deck code (Piltover
// Archive's shared format, which RiftAtlas reads) and build a view link.
import { getCodeFromDeck, SET_MAP } from '@piltoverarchive/riftbound-deck-codes';

export const RIFTATLAS_ORIGIN = 'https://riftatlas.com';

// Origins rune cards — the deck stores runes per domain, not per printing.
const RUNE_CODE = {
  Fury: 'OGN-007', Calm: 'OGN-042', Mind: 'OGN-089',
  Body: 'OGN-126', Chaos: 'OGN-166', Order: 'OGN-214',
};

// "ogn-047-298" → "OGN-047", "sfd-119a-221" → "SFD-119a", "unl-229*-219" →
// "UNL-229*", "ven-sp1-…" → "VEN-SP1". null if the format can't carry it.
export function cardCode(card) {
  const rid = card?.riftbound_id ?? card?.id ?? '';
  const [set, num] = rid.split('-');
  if (!set || !num || !(set.toUpperCase() in SET_MAP)) return null;
  const m = /^(r|sp)?(\d+)([abs*]?)$/i.exec(num);
  if (!m) return null;
  return `${set.toUpperCase()}-${(m[1] ?? '').toUpperCase()}${m[2]}${m[3].toLowerCase()}`;
}

// A card from a set the format doesn't know (e.g. a promo) falls back to a
// printing of the same card that it does.
function codeFor(card, allCards) {
  const direct = cardCode(card);
  if (direct || !card) return direct;
  const base = card.name.replace(/\s*\([^)]*\)\s*$/, '').trim();
  for (const c of allCards) {
    if (c.name === base || c.name === card.name) {
      const code = cardCode(c);
      if (code) return code;
    }
  }
  return null;
}

/**
 * Link that opens `deck` on RiftAtlas. Returns { url, skipped } — `skipped`
 * names cards that couldn't be encoded (url is null if nothing could be).
 */
export function riftAtlasLink(deck, cardById, name) {
  const all = [...cardById.values()];
  const skipped = [];
  const code = (id) => {
    const card = cardById.get(id);
    const c = codeFor(card, all);
    if (!c) skipped.push(card?.name ?? id);
    return c;
  };
  const tally = (into, id, n) => {
    const c = code(id);
    if (c && n > 0) into.set(c, (into.get(c) ?? 0) + n);
  };

  const main = new Map();
  if (deck.legendId) tally(main, deck.legendId, 1);
  for (const [id, n] of Object.entries(deck.main ?? {})) tally(main, id, n);
  for (const [domain, n] of Object.entries(deck.runes ?? {})) {
    if (RUNE_CODE[domain] && n > 0) main.set(RUNE_CODE[domain], (main.get(RUNE_CODE[domain]) ?? 0) + n);
  }
  const side = new Map();
  for (const [id, n] of Object.entries(deck.sideboard ?? {})) tally(side, id, n);
  const champion = deck.championId ? code(deck.championId) : null;
  const extra = (deck.bonusLegendIds ?? []).map(code).filter(Boolean);

  const toList = (m) => [...m].map(([cardCode, count]) => ({ cardCode, count }));
  if (!main.size) return { url: null, skipped };
  let deckCode;
  try {
    deckCode = getCodeFromDeck(toList(main), toList(side), champion ?? undefined, extra.length ? extra : undefined);
  } catch {
    return { url: null, skipped };
  }
  const params = new URLSearchParams({ code: deckCode });
  // RiftAtlas ignores names over 80 characters or with control characters.
  const clean = (name ?? '').replace(/[\p{Cc}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (clean) params.set('name', clean);
  return { url: `${RIFTATLAS_ORIGIN}/decks/view?${params}`, skipped };
}
