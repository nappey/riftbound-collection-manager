import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, load } from './helper.mjs';

const { default: riftbound } = await load('/src/games/riftbound.js');
const { buildNameMap, deckFromImport, parseDeckList } = await load('/src/utils/parseDeckList.js');
const { sharePayload, shareUrl, findShareCode, decodeShare } = await load('/src/utils/shareLink.js');

const cards = [
  card('jinx', 'Jinx - Loose Cannon', { type: 'Legend', energy: null, domain: ['Fury', 'Chaos'], tags: ['Jinx'] }),
  card('rebel', 'Jinx - Rebel', { supertype: 'Champion', tags: ['Jinx'] }),
  card('gust', 'Gust', { type: 'Spell', domain: ['Chaos'] }),
  card('hall', 'Hall of Legends', { type: 'Battlefield', energy: null, domain: [] }),
  card('fury', 'Fury Rune', { type: 'Rune', energy: null }),
];
const LIST = `Legend:
1 Jinx, Loose Cannon

Champion:
1 Jinx, Rebel

MainDeck:
3x Gust
2 Jinx - Rebel

Battlefields:
1 Hall of Legends

Runes:
7 Fury Rune

Sideboard:
Gust x2
1 Not A Real Card`;

test('section names from other sites are understood', () => {
  const s = parseDeckList('// Units (2)\n2 Gust\nSide:\n1 Gust', riftbound);
  assert.deepEqual(Object.keys(s), ['MainDeck', 'Sideboard']);
});

test('a decklist imports into the right zones', () => {
  const r = deckFromImport(LIST, buildNameMap(cards), riftbound);
  assert.deepEqual(r.legendIds, ['jinx']);
  assert.equal(r.championId, 'rebel');
  assert.equal(r.main.gust, 3);
  assert.equal(r.main.hall, 1);
  assert.equal(r.sideboard.gust, 2);
  assert.equal(r.runes.Fury, 7);
  assert.equal(r.unknown.length, 1);
});

test('a share link round-trips, and junk is refused', async () => {
  globalThis.window ??= { location: { origin: 'https://example.test', protocol: 'https:', href: 'https://example.test/', pathname: '/' } };
  const list = { main: { gust: 3 }, sideboard: { gust: 1 }, bench: {}, runes: { Fury: 7 }, championId: 'rebel' };
  const url = await shareUrl(sharePayload({ gameId: 'riftbound', name: 'Test', identityIds: ['jinx'], bonusLegendIds: [], list, notes: '' }));
  const back = await decodeShare(findShareCode(url));
  assert.ok(back);
  assert.match(JSON.stringify(back), /"gust":3/);
  assert.equal(await decodeShare('not-a-code'), null);
  assert.equal(await decodeShare('A'.repeat(20000)), null);
});
