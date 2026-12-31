import test from 'node:test';
import assert from 'node:assert/strict';
import { cardThumb } from '../src/utils/cardThumb.js';

test('Riot pictures get a width, keeping what is already in the link', () => {
  const url = 'https://cmsassets.rgpub.io/sanity/images/x/game_data_live/abc-1039x744.png?accountingTag=RB&or=90';
  assert.equal(cardThumb(url, 360), `${url}&w=360&fm=webp&q=80`);
  assert.equal(cardThumb('https://cmsassets.rgpub.io/sanity/images/x/abc.png', 200), 'https://cmsassets.rgpub.io/sanity/images/x/abc.png?w=200&fm=webp&q=80');
});

test('TCGplayer pictures use the 400px file when that is big enough', () => {
  const url = 'https://tcgplayer-cdn.tcgplayer.com/product/1_in_1000x1000.jpg';
  assert.equal(cardThumb(url, 360), 'https://tcgplayer-cdn.tcgplayer.com/product/1_in_400x400.jpg');
  assert.equal(cardThumb(url, 700), url);
});

test('your own art, bundled pictures and missing ones are left alone', () => {
  for (const url of ['data:image/webp;base64,AAA', './assets/rune.png', null, undefined]) assert.equal(cardThumb(url, 360), url);
});
