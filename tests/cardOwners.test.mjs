import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, load } from './helper.mjs';

const { cardOwners } = await load('/src/utils/cardOwners.js');
const plain = card('ogn-001', 'Jinx');
const alt = { ...card('ogn-001a', 'Jinx (Alternate Art)'), metadata: { alternate_art: true } };
const printings = [plain, alt];

test('lists who has any printing of a card, most copies first', () => {
  const { owners, wantedBy } = cardOwners([
    { id: 'a', name: 'Alex', collection: { 'ogn-001': 1 } },
    { id: 'b', name: 'Blair', collection: { 'ogn-001': 4 }, foil: { 'ogn-001a': 1 }, uft: { 'ogn-001': true } },
    { id: 'c', name: 'Casey', collection: { 'ogn-002': 3 }, lf: { 'ogn-001a': true } },
  ], printings);
  assert.deepEqual(owners.map((o) => [o.name, o.total, o.spare, o.uft]), [['Blair', 5, 1, true], ['Alex', 1, 0, false]]);
  assert.deepEqual(owners[0].printings.map((p) => [p.card.id, p.normal, p.foil]), [['ogn-001', 4, 0], ['ogn-001a', 0, 1]]);
  assert.deepEqual(wantedBy, [{ id: 'c', name: 'Casey' }]);
});

test('a card nobody has gives empty lists', () => {
  assert.deepEqual(cardOwners([{ id: 'a', name: 'Alex' }], printings), { owners: [], wantedBy: [] });
});
