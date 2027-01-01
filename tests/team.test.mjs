import test from 'node:test';
import assert from 'node:assert/strict';
import { card as make, load } from './helper.mjs';

const { borrowPlan, borrowText, setProgress, spareOf, swapsFor, wantedBoard } = await load('/src/utils/team.js');
const card = (id, name = id.toUpperCase()) => make(id, name);
const cards = ['a', 'b', 'c'].map((id) => card(id));
const byId = new Map(cards.map((c) => [c.id, c]));
const person = (id, collection = {}, extra = {}) => ({ id, name: id, collection, foil: {}, lf: {}, uft: {}, ...extra });
const alone = (c) => [c];

test('spares are copies past a playset, or one marked up for trade', () => {
  assert.equal(spareOf(byId.get('a'), person('x', { a: 5 })), 2);
  assert.equal(spareOf(byId.get('a'), person('x', { a: 3 })), 0);
  assert.equal(spareOf(byId.get('a'), person('x', { a: 1 }, { uft: { a: true } })), 1);
  assert.equal(spareOf(byId.get('a'), person('x', {}, { uft: { a: true } })), 0); // marked, but they don't have it
});

test('swaps split wanted cards from unfinished playsets', () => {
  const s = swapsFor(person('x', { a: 9, b: 4, c: 5 }), person('me', { a: 1, c: 3 }, { lf: { a: true } }), cards);
  assert.deepEqual(s.wanted.map((r) => [r.card.id, r.n]), [['a', 2]]);
  assert.deepEqual(s.gaps.map((r) => [r.card.id, r.n]), [['b', 1]]);
});

test('the wanted board puts cards you can help with first and never offers the person asking', () => {
  const me = person('me', { b: 5 }, { lf: { c: true } });
  const x = person('x', { a: 9 }, { lf: { a: true, b: true, gone: true } });
  const board = wantedBoard([me, x], byId, 'me');
  assert.deepEqual(board.map((r) => r.card.id), ['b', 'a', 'c']);
  assert.ok(board[0].youCanHelp);
  assert.deepEqual(board[1].spare, []);
  assert.ok(board[2].forYou);
});

test('borrowing asks the fewest people and says what is still missing', () => {
  const deck = { id: 'd', name: 'Deck', main: { a: 3, b: 3, c: 2 } };
  const people = [person('x', { a: 1, b: 1 }), person('y', { a: 5, b: 1 })];
  const plan = borrowPlan(deck, person('me', { a: 1 }), people, byId, alone);
  assert.equal(plan.short, 7);
  assert.deepEqual(plan.lenders.map((l) => [l.person.id, l.cards.map((c) => [c.card.id, c.n, c.spare])]),
    [['y', [['a', 2, 2], ['b', 1, 0]]], ['x', [['b', 1, 0]]]]);
  assert.deepEqual(plan.missing.map((m) => [m.card.id, m.n]), [['b', 1], ['c', 2]]);
  const spare = borrowPlan(deck, person('me', { a: 1 }), people, byId, alone, { onlySpare: true });
  assert.deepEqual(spare.lenders.map((l) => l.person.id), ['y']);
  assert.match(borrowText('Deck', plan), /y:\n- 2 A\n- 1 B\n\nx:\n- 1 B\n\nStill missing:\n- 1 B\n- 2 C$/);
});

test('borrowing counts every printing of a card together', () => {
  const alt = card('a2', 'A (Alternate Art)');
  const ids = new Map([...byId, ['a2', alt]]);
  const both = (c) => (c.id.startsWith('a') ? [byId.get('a'), alt] : [c]);
  const plan = borrowPlan({ id: 'd', main: { a: 2, a2: 1 } }, person('me', { a2: 1 }), [person('x', { a: 2 })], ids, both);
  assert.equal(plan.short, 2);
  assert.equal(plan.lenders[0].n, 2);
  assert.deepEqual(plan.missing, []);
});

test('set progress counts owned cards and finished playsets', () => {
  assert.deepEqual(setProgress(person('x', { a: 3, b: 1 }), cards, ['OGN']), [{ id: 'OGN', total: 3, owned: 2, done: 1 }]);
});
