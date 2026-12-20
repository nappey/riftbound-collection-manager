import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, load } from './helper.mjs';

const { addMissingPrintings } = await load('/src/games/riftboundData.js');
const { printingLabel, indexPrintings, printingsOf, promosByCard } = await load('/src/utils/printings.js');
const { PROMO_FOLD_SETS } = await load('/src/games/riftboundRules.js');

const make = (id, name, set, opts = {}, extra = {}) => ({
  ...card(id, name, { set, ...opts }),
  collector_number: Number(id.match(/-(\d+)/)?.[1]),
  media: { image_url: 'https://example.test/regular.jpg' }, ...extra,
});
const product = (productId, name, number, { type = 'Unit', rarity = 'Promo', imageCount = 1 } = {}) => ({
  productId, name, imageCount, imageUrl: `https://tcgplayer-cdn.tcgplayer.com/product/${productId}_200w.jpg`,
  extendedData: [{ name: 'Number', value: number }, { name: 'Rarity', value: rarity }, { name: 'Card Type', value: type }],
});

// Serves tcgcsv's groups and products from memory.
async function withProducts(groups, cards) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const id = String(url).match(/\/(\d+)\/products$/)?.[1];
    const results = id ? groups[id].products : Object.entries(groups).map(([groupId, g]) => ({ groupId, abbreviation: g.abbr, name: g.abbr }));
    return { ok: true, json: async () => ({ results }) };
  };
  try { return await addMissingPrintings(cards, 'https://tcg.test'); } finally { globalThis.fetch = real; }
}

const base = [
  make('ogn-010-298', 'Boneshiver', 'OGN'),
  make('sfd-137-221', 'Harpoon Squad', 'SFD'),
  make('ogn-251-298', 'Jinx - Loose Cannon', 'OGN', { type: 'Legend' }),
  make('ogn-251a-298', 'Jinx - Loose Cannon (Alternate Art)', 'OGN', { type: 'Legend' }, { metadata: { alternate_art: true } }),
  make('ogs-017-024', 'Dark Child - Starter', 'OGS', { type: 'Legend' }),
  make('x4', 'Annie - Dark Child', 'OPP', { type: 'Legend' }, { riftbound_id: 'opp-017-024', collector_number: 17 }),
  make('unl-001-219', 'Ambessa - The Wolf', 'UNL', { supertype: 'Champion' }),
  make('x1', 'Boneshiver', 'OPP', {}, { riftbound_id: 'opp-010-298', tcgplayer_id: '1' }),
  make('x2', 'Harpoon Squad', 'OPP', {}, { riftbound_id: 'opp-137-221', tcgplayer_id: '2' }),
  make('x3', 'Jinx - Loose Cannon (Metal)', 'OPP', { type: 'Legend' }, { riftbound_id: 'opp-251-298', tcgplayer_id: '3' }),
];
const cards = await withProducts({
  1: { abbr: 'OPP', products: [
    product(1, 'Boneshiver', '010/298'),
    product(2, 'Harpoon Squad', '137/221', { imageCount: 0 }),
    product(3, 'Jinx, Loose Cannon (Metal) (Best Of)', '251/298', { type: 'Legend' }),
    product(4, 'Boneshiver (Top 8)', '010/298', { imageCount: 0 }),
  ] },
  2: { abbr: 'RFTB', products: [
    product(5, 'Ambessa, The Wolf (T1 Worlds Champion Player Bundle)', 'T1A 002/005', { rarity: 'Showcase' }),
    product(6, 'Jinx, Loose Cannon', '001*/005', { type: 'Legend' }),
    product(7, 'Boneshiver (Oversized)', '010/298'),
    product(8, 'Boneshiver', '003/003'),
    { productId: 9, name: 'Secret Garden Box', extendedData: [] },
  ] },
}, base);
const byId = Object.fromEntries(cards.map((c) => [c.id, c]));

test('a promo shows its own scan, not the regular card', () => {
  assert.match(byId.x1.media.image_url, /product\/1_in_1000x1000/);
  assert.ok(!byId.x1.metadata.art_stand_in);
  assert.equal(byId['ogn-010-298'].media.image_url, 'https://example.test/regular.jpg');
});

test('a promo with no photo keeps the regular art, marked as a stand-in', () => {
  for (const id of ['x2', 'tcg-4']) {
    assert.equal(byId[id].media.image_url, 'https://example.test/regular.jpg');
    assert.equal(byId[id].metadata.art_stand_in, true);
  }
});

test('the merged bundle group splits back into its promo sets', () => {
  assert.deepEqual([5, 6, 7, 8].map((n) => byId[`tcg-${n}`].set.set_id), ['T1W', 'KDA', 'RWB', 'SGN']);
  assert.equal(byId['tcg-5'].collector_number, 2);
  assert.equal(byId['tcg-9'], undefined);
});

test('labels name the set first, then the kind of printing', () => {
  const label = (id) => printingLabel(byId[id]);
  assert.equal(label('ogn-010-298'), 'Origins');
  assert.equal(label('ogn-251a-298'), 'Origins · Alternate Art');
  assert.equal(label('x1'), 'Origins · Promo');
  assert.equal(label('x3'), 'Origins · Metal · Best Of');
  assert.equal(label('tcg-4'), 'Origins · Top 8');
  assert.equal(label('tcg-5'), 'T1 Worlds · Player Bundle');
  assert.equal(label('tcg-6'), 'K/DA');
  assert.equal(label('tcg-7'), 'Origins · Worlds · Oversized');
});

test('promos fold into the plain card they reprint, once', () => {
  const map = promosByCard(cards, PROMO_FOLD_SETS);
  assert.deepEqual(map.get('ogn-010-298').map((c) => c.id), ['x1', 'tcg-4', 'tcg-7', 'tcg-8']);
  assert.deepEqual(map.get('ogn-251-298').map((c) => c.id), ['x3', 'tcg-6']);
  assert.equal(map.get('ogn-251a-298'), undefined);
  assert.deepEqual(map.get('ogs-017-024').map((c) => c.id), ['x4']); // named differently
  assert.deepEqual(map.get('unl-001-219').map((c) => c.id), ['tcg-5']);
});

test('a card window lists regular and promo printings from any of them', () => {
  const map = promosByCard(cards, PROMO_FOLD_SETS);
  const index = indexPrintings(cards);
  const ids = (id) => printingsOf(byId[id], index, map).map((c) => c.id);
  assert.deepEqual(ids('x4'), ['ogs-017-024', 'x4']);
  assert.deepEqual(ids('ogs-017-024'), ['ogs-017-024', 'x4']);
  assert.deepEqual(ids('x3').sort(), ['ogn-251-298', 'ogn-251a-298', 'tcg-6', 'x3']);
});
