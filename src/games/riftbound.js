// Riftbound (Riot's League of Legends TCG) — game config + data adapter.
// Card data comes from Riot's card gallery (promo sets from riftcodex); prices
// and promo art from tcgcsv (category 89).
import RiftText from '../components/RiftText';
import { splitRiftParagraphs } from '../utils/riftText';
import { augmentRunes } from '../utils/runeArt';
import { loadCardData, loadPrices } from './riftboundData';
import { SET_LOGOS } from '../utils/setLogos';
import { toCSV, buildRidMap, matchCSVRows } from '../utils/csvImport';
import * as rules from './riftboundRules';
import { defineGame } from './defineGame';
import { riftAtlasLink } from './riftAtlas';
import legacyIds from './riftboundLegacyIds.json';

// Card data comes from riftboundData.js (shared with the Pages snapshot
// script); the app adds the curated local rune art on top.
async function loadCards(bases, onProgress) {
  return augmentRunes(await loadCardData(bases, onProgress));
}

// ── CSV (Piltover Archive format) ──────────────────────────────

// "unl-001-219" → "UNL-001",  "unl-145a-219" → "UNL-145a"
function variantNumber(card) {
  const rid = card.riftbound_id;
  if (rid) return rid.replace(/-\d+$/, '').toUpperCase();
  const num = String(card.collector_number ?? '').padStart(3, '0');
  return `${card.set?.set_id ?? 'UNK'}-${num}`;
}

const capitalize = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

const SET_DISPLAY = Object.fromEntries(rules.SETS.map(s => [s.id, s.label]));

function generateCSV(allCards, collection, foilCollection) {
  const rows = [[
    'Variant Number', 'Card Name', 'Set', 'Set Prefix', 'Rarity',
    'Variant Type', 'Variant Label', 'Quantity', 'Language', 'Condition',
    'Grading Company', 'Grading Value', 'Grading Label', 'Notes',
  ]];

  for (const card of allCards) {
    const count     = collection[card.id] ?? 0;
    const foilCount = foilCollection[card.id] ?? 0;
    if (count === 0 && foilCount === 0) continue;

    const varNum  = variantNumber(card);
    const setId   = card.set?.set_id ?? '';
    const setName = SET_DISPLAY[setId] ?? card.set?.label ?? setId;
    const rarity  = capitalize(card.classification?.rarity ?? '');
    const isAlt   = card.metadata?.alternate_art;

    if (count > 0) {
      rows.push([
        varNum, card.name, setName, setId, rarity,
        isAlt ? 'Alt Art' : 'Standard',
        isAlt ? 'Alt Art' : 'Standard',
        count, 'English', 'Near Mint', '', '', '', '',
      ]);
    }
    if (foilCount > 0) {
      rows.push([
        varNum, card.name, setName, setId, rarity,
        'Foil', 'Foil',
        foilCount, 'English', 'Near Mint', '', '', '', '',
      ]);
    }
  }
  return toCSV(rows);
}

function matchCSV(rows, allCards) {
  return matchCSVRows(rows, buildRidMap(allCards), allCards);
}

// ── Deck rules ─────────────────────────────────────────────────

const ELEMENTAL_DOMAINS = ['Body', 'Calm', 'Chaos', 'Fury', 'Mind', 'Order'];
const MAIN_TARGET = 40;
const SIDEBOARD_MAX = 10;
const RUNE_TARGET = 12;
const BATTLEFIELD_TARGET = 3; // three different battlefields (each is a singleton)

const legendDomains = (card) =>
  (card?.classification?.domain ?? []).filter(d => ELEMENTAL_DOMAINS.includes(d));

function prepopulateRunes(domains) {
  const runes = {};
  const n = domains.length;
  if (!n) return runes;
  const base = Math.floor(RUNE_TARGET / n);
  let rem = RUNE_TARGET - base * n;
  for (const d of domains) runes[d] = base + (rem-- > 0 ? 1 : 0);
  return runes;
}

const typeOf = (c) => c.classification?.supertype === 'Champion' ? 'Champion' : c.classification?.type;
// Every type filter a card answers to: a champion unit is both a Champion and a Unit.
const typesOf = (c) => {
  const t = typeOf(c), base = c.classification?.type;
  return base && base !== t ? [t, base] : [t];
};

// The champion a legend belongs to — legends are named "Champion - Title"
// (riotGallery builds that name). Its tags can't be used: Ziggs is tagged
// ["Yordle", "Ziggs"], which would match every Yordle's signature card.
// Starter legends ("Dark Child - Starter") break the naming pattern, but carry
// the champion as their only tag.
function legendChampion(legend) {
  const prefix = (legend?.name ?? '').replace(rules.VARIANT_SUFFIX, '').split(' - ')[0].trim();
  const tags = legend?.tags ?? [];
  if (tags.includes(prefix) || tags.length !== 1) return prefix;
  return tags[0];
}

// Signature cards are only playable under their own champion's legend, and a
// deck may run at most three of them.
const SIGNATURE_MAX = 3;
const isSignature = (card) => card?.classification?.supertype === 'Signature';
const signatureFits = (card, legend) => !isSignature(card) || (card.tags ?? []).includes(legendChampion(legend));

// Neeko, Blending In (Radiance): "If Neeko is in your deck, choose 3 different
// legends in addition to your starting legend. (Different means none match
// names.)" The extra legends can be any domain and don't change the deck's.
const NEEKO = 'neeko - blending in';
const BONUS_LEGENDS = 3;

const deck = {
  identity: { kind: 'single', label: 'Legend', max: 1 },
  bonusLegends: {
    label: 'Neeko legends',
    count: BONUS_LEGENDS,
    grantedBy: (card) => !!card && rules.printingKey(card) === NEEKO,
    uniqueBy: (card) => rules.printingKey(card),
  },
  hasChampion: true,
  // A chosen champion is a champion unit of the legend's own champion.
  championFits: (card, legend) => (card?.tags ?? []).includes(legendChampion(legend)),
  hasRunes: true,
  scoreToWin: 8, // victory score — the match tracker's default target
  // Playtest: 4-card opening hand, set aside up to 2 to redraw, 1 draw a turn.
  playtest: { hand: 4, mulligan: 2, draw: 1, skipTypes: ['Battlefield', 'Legend', 'Rune'] },
  // "Open in RiftAtlas" — returns { url, skipped } for a deck.
  openOnline: { label: 'Open in RiftAtlas', site: 'RiftAtlas', link: riftAtlasLink },
  hasBattlefields: true,
  main: { min: MAIN_TARGET, max: MAIN_TARGET },
  sideboardMax: SIDEBOARD_MAX,
  runeTarget: RUNE_TARGET,
  battlefieldTarget: BATTLEFIELD_TARGET,
  copyCap: (card) => (rules.isSingleton(card) ? 1 : 3),
  // Type quick-filter chips for the card library (matches classification.type,
  // except 'Champion' which is a supertype).
  libraryTypes: ['Legend', 'Champion', 'Unit', 'Spell', 'Gear', 'Rune', 'Battlefield'],
  typeOf,
  typesOf,
  typeOrder: { Champion: 0, Unit: 1, Spell: 2, Gear: 3, Rune: 4, Battlefield: 5 },
  statTypes: [['Champions', 'Champion'], ['Units', 'Unit'], ['Spells', 'Spell'], ['Gear', 'Gear'], ['Battlefields', 'Battlefield']],
  curveMax: 7,
  costLabel: 'Energy',
  factionLabel: 'Domains',
  identityFactions: legendDomains,
  seedRunes: (identityCards) => prepopulateRunes(legendDomains(identityCards[0])),
  // A card is playable if every elemental domain it has is one of the
  // legend's domains; domainless/neutral cards are always allowed.
  libraryFilter: (card, identityCards) => {
    const legendSet = new Set(legendDomains(identityCards[0]));
    return (card.classification?.domain ?? [])
      .filter(d => ELEMENTAL_DOMAINS.includes(d))
      .every(d => legendSet.has(d))
      && signatureFits(card, identityCards[0]);
  },
  // Never offered in the library: runes live in the rune deck (counted by
  // domain), and tokens are made during play rather than deck-built.
  libraryExclude: (card) => card.classification?.type === 'Rune' || card.classification?.supertype === 'Token',
  // Domains to filter the library by, in order; cards with none are "Colorless".
  libraryFactions: (identityCards) => (identityCards.length ? legendDomains(identityCards[0]) : ELEMENTAL_DOMAINS),
  cardFactions: (card) => legendDomains(card),
  neutralLabel: 'Colorless',
  stepCopy: {
    pickIdentity: 'Pick your legend — it sets your domains and rune deck.',
    addCards: "Add units, spells and gear — showing your legend's domains:",
    mainStep: 'Main Deck',
    battlefields: `Choose ${BATTLEFIELD_TARGET} battlefields — one of each.`,
    identityEmpty: 'Click a Legend in the library — its domains set up your rune deck.',
    mainEmpty: 'Empty — add cards from the library. Set a chosen champion from a champion in your deck.',
  },
  validate: ({ deck: d, analysis, champion, bonusCards }) => [
    { key: 'legend', ok: !!d.legendId, label: 'Legend' },
    ...(bonusCards ? [{ key: 'bonus', ok: bonusCards.length === BONUS_LEGENDS, label: `Neeko legends ${bonusCards.length}/${BONUS_LEGENDS}` }] : []),
    { key: 'champion', ok: !!champion, label: 'Chosen champion' },
    ...(() => {
      const sig = analysis.mainRows.reduce((n, r) => (isSignature(r.card) ? n + r.qty : n), 0);
      return sig ? [{ key: 'signature', ok: sig <= SIGNATURE_MAX, over: sig > SIGNATURE_MAX, label: `Signature ${sig}/${SIGNATURE_MAX}` }] : [];
    })(),
    { key: 'main', ok: analysis.mainCount === MAIN_TARGET, label: `Main ${analysis.mainCount}/${MAIN_TARGET}` },
    { key: 'battlefields', ok: analysis.battlefieldCount === BATTLEFIELD_TARGET, over: analysis.battlefieldCount > BATTLEFIELD_TARGET, label: `Battlefields ${analysis.battlefieldCount}/${BATTLEFIELD_TARGET}` },
    { key: 'runes', ok: analysis.runeCount === RUNE_TARGET, label: `Runes ${analysis.runeCount}/${RUNE_TARGET}` },
    { key: 'sb', ok: analysis.sideboardCount <= SIDEBOARD_MAX, over: analysis.sideboardCount > SIDEBOARD_MAX, label: `SB ${analysis.sideboardCount}/${SIDEBOARD_MAX}` },
  ],
  buildDecklistText: ({ deck: d, analysis, identityCards, champion, bonusCards }) => {
    // Plain card names: an Alt Art / Signature / Special Art printing exports as
    // its base card, which is what other sites (and our importer) read.
    const name = (c) => c.name.replace(rules.VARIANT_SUFFIX, '').trim();
    // One line per card: two printings of the same card merge their counts.
    const lines = (rows) => {
      const qty = new Map();
      for (const { card, qty: n } of rows) qty.set(name(card), (qty.get(name(card)) ?? 0) + n);
      return [...qty].map(([n, q]) => `${q} ${n}\n`).join('');
    };
    let out = '';
    // Neeko's extra legends follow the starting legend; the importer reads the
    // first legend as the starting one and the rest as Neeko's picks.
    const legends = identityCards[0] ? [identityCards[0], ...(bonusCards ?? [])] : [];
    if (legends.length) out += `Legend:\n${legends.map(c => `1 ${name(c)}`).join('\n')}\n\n`;
    if (champion) out += `Champion:\n1 ${name(champion)}\n\n`;
    if (analysis.mainRows.length) {
      out += 'MainDeck:\n';
      out += lines(analysis.mainRows);
      out += '\n';
    }
    if (analysis.battlefieldRows.length) {
      out += 'Battlefields:\n';
      out += lines(analysis.battlefieldRows);
      out += '\n';
    }
    const runeEntries = Object.entries(d.runes).filter(([, n]) => n > 0);
    if (runeEntries.length) {
      out += 'Runes:\n';
      for (const [domain, n] of runeEntries) out += `${n} ${domain} Rune\n`;
      out += '\n';
    }
    if (analysis.sideboardRows.length) {
      out += 'Sideboard:\n';
      out += lines(analysis.sideboardRows);
      out += '\n';
    }
    return out.trimEnd();
  },
  importPlaceholder: `Paste a decklist (works with this app's export or
plain text from other sites):

Legend:
1 Pyke, Bloodharbor Ripper

MainDeck:
3 Sneaky Deckhand
3 Tideturner

Runes:
6 Fury Rune
6 Chaos Rune

Sideboard:
2 Downwell`,
  checkPlaceholder: `Legend:
1 Pyke, Bloodharbor Ripper

Champion:
1 Pyke, Returned

MainDeck:
3 Sneaky Deckhand
3 Tideturner
3 Bewitching Spirit
2 Abandon
2 Gust

Battlefields:
1 The Arena's Greatest
1 Hall of Legends
1 Ripper's Bay

Runes:
6 Fury Rune
6 Chaos Rune

Sideboard:
2 Brynhir Thundersong
2 Downwell`,
  checkHeaders: ['Legend:', 'Champion:', 'MainDeck:'],
  sectionOrder: ['Legend', 'Champion', 'MainDeck', 'Battlefields', 'Runes', 'Sideboard'],
  sectionLabels: {
    Legend: 'Legend', Champion: 'Champion', MainDeck: 'Main Deck',
    Battlefields: 'Battlefields', Runes: 'Rune Deck', Sideboard: 'Sideboard',
  },
  // Header words other sites use, mapped to our canonical section names.
  sectionAliases: {
    legend: 'Legend', legends: 'Legend',
    champion: 'Champion', champions: 'Champion',
    main: 'MainDeck', maindeck: 'MainDeck', 'main deck': 'MainDeck',
    deck: 'MainDeck', units: 'MainDeck', spells: 'MainDeck', gear: 'MainDeck',
    battlefield: 'Battlefields', battlefields: 'Battlefields',
    rune: 'Runes', runes: 'Runes', 'rune deck': 'Runes',
    sideboard: 'Sideboard', side: 'Sideboard', sb: 'Sideboard',
  },
  elementalFactions: ELEMENTAL_DOMAINS,
};

export default defineGame({
  id: 'riftbound',
  label: 'Riftbound',
  api: { loadCards },
  // riftcodex id → riftbound_id for main-set cards saved before the switch to
  // Riot's gallery; App and Friends re-key saved data through it on load.
  idRemap: new Map(Object.entries(legacyIds)),
  prices: {
    tcgcsvCategory: 89, load: loadPrices,
    // Written daily by the Pages workflow; the app reads the same file.
    historyUrl: 'https://nappey.github.io/riftbound-collection-manager/deckbuilder/data/price-history.json',
  },
  sets: rules.SETS,
  faction: { key: 'domain', label: 'Domain', values: ['Body', 'Calm', 'Chaos', 'Fury', 'Mind', 'Order'], neutral: 'Colorless' },
  attributes: [
    { key: 'energy', label: 'Energy' },
    { key: 'power', label: 'Power' },
    { key: 'might', label: 'Might' },
  ],
  costLabel: 'Energy',
  types: ['Unit', 'Spell', 'Gear', 'Legend', 'Battlefield'],
  rarities: ['Common', 'Uncommon', 'Rare', 'Showcase'],
  rarityOrder: { common: 0, uncommon: 1, rare: 2, showcase: 3 },
  statsRarities: ['common', 'uncommon', 'rare', 'epic', 'showcase'],
  rarityClass: { epic: 'epic', rare: 'rare', showcase: 'showcase' },
  features: { runeBox: true, promoBox: true, setLogos: SET_LOGOS },
  rules,
  text: { Component: RiftText, split: splitRiftParagraphs },
  csv: { generate: generateCSV, match: matchCSV },
  export: {
    title: 'Riftbound Collection',
    buyListTitle: 'Riftbound Buy List',
    contentOptions: ['foils', 'champions', 'signatures', 'allOwned', 'lookingFor', 'upForTrade'],
  },
  deck,
});
