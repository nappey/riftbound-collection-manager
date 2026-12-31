import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helper.mjs';

const { fetchRiotCards } = await load('/src/games/riotGallery.js');

const raw = (i, type, size) => ({
  id: `sfd-${String(i).padStart(3, '0')}-221`, name: `Card ${i}`, collectorNumber: i, orientation: 'portrait',
  cardType: { type: [{ id: type.toLowerCase(), label: type }] }, set: { value: { id: 'SFD', label: 'Spiritforged' } },
  cardImage: { url: `https://example.test/abc-${size}.png?accountingTag=RB` },
});

test('sideways battlefield images are asked for upright; others are untouched', async () => {
  const cards = [raw(1, 'Battlefield', '744x1039'), raw(2, 'Battlefield', '1039x744'), raw(3, 'Unit', '744x1039')];
  for (let i = 4; i < 60; i++) cards.push(raw(i, 'Unit', '744x1039'));
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { cards } })}</script>`;
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(html);
  try {
    const [side, wide, unit] = await fetchRiotCards('https://example.test');
    assert.match(side.media.image_url, /&or=90$/);
    assert.doesNotMatch(wide.media.image_url, /or=90/);
    assert.doesNotMatch(unit.media.image_url, /or=90/);
  } finally { globalThis.fetch = real; }
});

test('Radiance takes its card type from tcgcsv; other sets keep the gallery type', async () => {
  const { enrichFromTcg, applyCardFixes } = await load('/src/games/riotGallery.js');
  const card = (set, rid, type) => ({
    riftbound_id: rid, set: { set_id: set }, text: {},
    classification: { type, supertype: null, domain: ['Chaos'] }, attributes: {},
  });
  const product = (id, num, cardType) => ({ productId: id, extendedData: [
    { name: 'Number', value: num }, { name: 'Card Type', value: cardType }] });
  const products = {
    1: [product(11, '101/167', 'Spell'), product(12, '120/167', 'Champion Unit'), product(13, '200/167', 'Gear;Token')],
    2: [product(21, '078/221', 'Spell')],
  };
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/groups')) return new Response(JSON.stringify({ results: [{ abbreviation: 'RAD', groupId: 1 }, { abbreviation: 'SFD', groupId: 2 }] }));
    return new Response(JSON.stringify({ results: products[url.split('/').at(-2)] }));
  };
  try {
    const [offer, resto, token, portal] = await enrichFromTcg([
      card('RAD', 'rad-101-167', 'Gear'), card('RAD', 'rad-120-167', 'Gear'),
      card('RAD', 'rad-200-167', null), card('SFD', 'sfd-078-221', 'Gear')], 'https://tcg.test');
    assert.equal(offer.classification.type, 'Spell');
    assert.deepEqual([resto.classification.type, resto.classification.supertype], ['Unit', 'Champion']);
    assert.equal(token.classification.type, 'Gear'); // "Gear;Token" → Gear
    assert.equal(portal.classification.type, 'Gear'); // not Radiance: the gallery wins
  } finally { globalThis.fetch = real; }

  const fixed = applyCardFixes([card('SFD', 'sfd-011a-221', 'Spell')],
    { 'sfd-011-221': { attributes: { energy: 3 } } });
  assert.equal(fixed[0].attributes.energy, 3); // alt art picks up its base card's fix
});
