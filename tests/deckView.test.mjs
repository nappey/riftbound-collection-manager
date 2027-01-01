import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, load } from './helper.mjs';

const { energyCurve, groupByType, listCounts, rowsToChanges, withChanges } = await load('/src/utils/deckView.js');
const { decodeShare, encodeShare, findShareCode, readShare } = await load('/src/utils/shareLink.js');

const cards = [card('a', 'A', { energy: 1 }), card('b', 'B', { energy: 9, supertype: 'Champion' }), card('bf', 'BF', { type: 'Battlefield', energy: 0 })];
const cardById = new Map(cards.map((c) => [c.id, c]));

test('battlefields stay out of the main count and the curve', () => {
  const list = { main: { a: 3, b: 2, bf: 1, gone: 3 }, sideboard: { a: 1 } };
  assert.deepEqual(listCounts(list, cardById), { main: 5, battlefields: 1, sideboard: 1 });
  assert.deepEqual(energyCurve(list.main, cardById), [0, 3, 0, 0, 0, 0, 0, 2]);
  assert.deepEqual(groupByType(list.main, cardById).map(([t]) => t), ['Champion', 'Unit', 'Battlefield']);
});

test('changes apply to a copy of the list', () => {
  const list = { main: { a: 3, b: 1 }, sideboard: {} };
  const changes = rowsToChanges([{ zone: 'main', card: cards[0], fits: -1 }, { zone: 'main', card: cards[1], fits: -1 }, { zone: 'sideboard', card: cards[0], fits: 1 }, { zone: 'main', card: cards[2], fits: 0 }]);
  const next = withChanges(list, changes);
  assert.deepEqual([next.main, next.sideboard, list.main], [{ a: 2 }, { a: 1 }, { a: 3, b: 1 }]);
});

test('a hand-made link can only bring in known cards, sane counts and plain text', async () => {
  const code = await encodeShare({ v: 1, g: 'riftbound', n: { x: 1 }, id: ['a', 'nope', 5], ch: 'nope', m: { a: 999999, b: -1, bf: '3', nope: 2 }, s: null, b: [], r: { Fury: 7, Evil: 2 }, no: ['x'] });
  const p = await decodeShare(findShareCode(`https://example.test/#deck=${code}`));
  const d = readShare(p, { hasCard: (id) => cardById.has(id), isFaction: (f) => f === 'Fury' });
  assert.deepEqual(d, { v: 1, g: 'riftbound', n: 'Shared deck', id: ['a'], bl: [], ch: null, m: { a: 12 }, s: {}, b: {}, r: { Fury: 7 }, no: '' });
});
