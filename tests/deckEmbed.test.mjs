import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card } from './helper.mjs';
import { deckEmbed, embedIndex, withEmbed } from '../src/utils/deckEmbed.js';
import { builderUrl, decodeShare, findShareCode, sharePayload, shareUrl, treeUrl } from '../src/utils/shareLink.js';
import { onRequest } from '../functions/deck.js';

const art = 'https://cmsassets.rgpub.io/sanity/images/x/y/abc-744x1039.png?accountingTag=RB';
const legend = { ...card('l1', "Kai'Sa - Daughter of the Void", { type: 'Legend', domain: ['Fury', 'Mind'] }), media: { image_url: art } };
const promo = { ...card('l2', "Kai'Sa - Daughter of the Void (Metal)", { type: 'Legend', domain: ['Fury', 'Mind'] }), media: { image_url: 'https://tcgplayer-cdn.tcgplayer.com/1.jpg' } };
const cards = [legend, promo, card('b1', 'Back-Alley Bar', { type: 'Battlefield' }),
  ...Array.from({ length: 30 }, (_, i) => card(`u${i}`, `Some Long Unit Name ${i}`, { energy: i }))];
const index = embedIndex(cards);
const payload = (over = {}) => sharePayload({
  gameId: 'riftbound', name: 'Alex <aggro> "fast"', identityIds: ['l1'], list: { main: { u5: 3, u1: 2, b1: 1 }, sideboard: { u9: 2 }, championId: 'u5' }, ...over,
});

test('a preview names the legend, domains and counts, champion first', () => {
  const e = deckEmbed(payload(), index);
  assert.equal(e.description, "👑 Kai'Sa - Daughter of the Void\n🔴 Fury  🔵 Mind\n🃏 5 main · 1 battlefield · 2 sideboard\n\n3× Some Long Unit Name 5, 2× Some Long Unit Name 1");
  assert.match(e.image, /rect=.*fm=jpg/);
  assert.equal(deckEmbed(payload({ identityIds: ['l2'] }), index).image, e.image); // promos borrow the regular art
});

test('long lists are cut to fit, and unknown cards are ignored', () => {
  const main = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`u${i}`, 3]));
  const e = deckEmbed(payload({ list: { main: { ...main, nope: 3, constructor: 3 } } }), index);
  assert.ok(e.description.length <= 340);
  assert.match(e.description, /90 main/);
  assert.match(e.description, / \+\d+ more$/);
});

test('notes never reach the preview, and names cannot break out of the tags', () => {
  const html = withEmbed('<head><meta name="theme-color" content="#000" /><title>x</title></head>', deckEmbed(payload({ notes: 'SECRET' }), index), 'https://s/deck');
  assert.ok(!html.includes('SECRET') && !html.includes('<aggro>') && !html.includes('"fast"'));
  assert.equal(html.match(/theme-color/g).length, 1);
});

test('every kind of link can be read back', async () => {
  const url = await shareUrl(payload());
  assert.match(url, /^https:\/\/riftbound-card-manager\.pages\.dev\/deck\?d=[\w-]+$/);
  const code = findShareCode(`look: ${url} nice`);
  assert.equal((await decodeShare(code)).n, 'Alex <aggro> "fast"');
  assert.equal(findShareCode(url.replace('?d=', '?utm=1&d=')), code);
  assert.equal(findShareCode(builderUrl(code)), code);
  assert.ok(findShareCode(await treeUrl({ kind: 'build-tree', nodes: [] })));
  assert.equal(findShareCode('3 Blind Fury'), null);
});

test('the page still opens when the link or the data is broken', async () => {
  const env = (data) => ({ ASSETS: { fetch: async (u) => new Response(u.pathname === '/' ? '<title>App</title><div id="root"></div>' : data) } });
  const get = async (url, data = JSON.stringify(index)) => (await onRequest({ request: new Request(url), env: env(data) }));
  assert.match(await (await get(await shareUrl(payload()))).text(), /og:image/);
  for (const res of [await get('https://s/deck?d=junk'), await get('https://s/deck'), await get(await shareUrl(payload()), 'not json')]) {
    const html = await res.text();
    assert.match(html, /Riftbound decklist/);
    assert.match(html, /id="root"/);
  }
  assert.equal((await get('https://s/deck/?d=a')).headers.get('location'), 'https://s/deck?d=a');
});
