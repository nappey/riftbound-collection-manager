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
