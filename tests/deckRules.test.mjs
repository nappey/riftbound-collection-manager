import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, load } from './helper.mjs';

const { default: riftbound } = await load('/src/games/riftbound.js');
const { zoneRoom, nextQty, cutSuggestions } = await load('/src/utils/deckRules.js');
const R = riftbound.deck;
const unit = card('u', 'Poro');
const field = card('b', 'Hall of Legends', { type: 'Battlefield', energy: null });
const deck = (d) => ({ main: {}, sideboard: {}, bench: {}, ...d });

test('bench copies do not use up main-deck room', () => {
  const r = zoneRoom(unit, deck({ main: { u: 1 }, bench: { u: 2 } }), R);
  assert.deepEqual(r.room, { main: 2, sideboard: 3, bench: 1 });
  assert.equal(r.why.main, '');
});

test('three copies fill a zone, and it says so', () => {
  const r = zoneRoom(unit, deck({ main: { u: 3 } }), R);
  assert.equal(r.room.main, 0);
  assert.equal(r.why.main, 'Already at 3 copies');
});

test('a nearly full sideboard limits how many fit', () => {
  const r = zoneRoom(unit, deck({ sideboard: { x: R.sideboardMax - 1 } }), R);
  assert.equal(r.room.sideboard, 1);
  assert.equal(r.why.sideboard, '');
  const full = zoneRoom(unit, deck({ sideboard: { x: R.sideboardMax } }), R);
  assert.equal(full.room.sideboard, 0);
  assert.equal(full.why.sideboard, `Sideboard full (${R.sideboardMax}/${R.sideboardMax})`);
});

test('battlefields: one of each, and no more once the set is chosen', () => {
  assert.deepEqual(zoneRoom(field, deck(), R, 2).room, { main: 1, sideboard: 1, bench: 1 });
  const full = zoneRoom(field, deck(), R, R.battlefieldTarget);
  assert.equal(full.room.main, 0);
  assert.match(full.why.main, /battlefields chosen/);
});

test('nextQty keeps counts within 0 and the limits', () => {
  assert.equal(nextQty({ u: 2 }, 'main', unit, 3, R), 3);
  assert.equal(nextQty({ u: 1 }, 'main', unit, -5, R), 0);
  assert.equal(nextQty({ x: R.sideboardMax - 1 }, 'sideboard', unit, 3, R), 1);
  assert.equal(nextQty({ x: R.sideboardMax }, 'sideboard', unit, 1, R), 0);
});

test('taking a copy out of an over-limit import removes just one', () => {
  assert.equal(nextQty({ u: 5 }, 'main', unit, -1, R), 4);
  assert.equal(nextQty({ u: 5 }, 'main', unit, 1, R), 5);
});

test('cut suggestions rank bad, then flex, and protect core and champion', () => {
  const rows = ['bad', 'flex', 'core', 'champ', 'plain'].map(id => ({ card: card(id, id), qty: id === 'champ' ? 1 : 2 }));
  const picks = cutSuggestions(rows, { tags: { bad: 'bad', flex: 'flex', core: 'core' }, championId: 'champ', costOf: c => c.attributes.energy });
  assert.deepEqual(picks.map(p => p.card.id), ['bad', 'flex']);
  assert.deepEqual(picks[0].reasons, ['tagged bad']);
});

test('cut suggestions use how often builds play a card, not the core’s copies', () => {
  const rows = [{ card: card('a', 'A'), qty: 2 }, { card: card('c', 'C'), qty: 2 }];
  const picks = cutSuggestions(rows, { costOf: () => 2, share: new Map([['a', 0.25], ['c', 0.25]]), coreMain: { c: 2 } });
  assert.deepEqual(picks.map(p => [p.card.id, p.reasons[0]]), [['a', 'in 25% of builds']]);
});
