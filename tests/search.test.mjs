import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helper.mjs';

const { fold, searcher, searchScore } = await load('/src/utils/search.js');
const { findQuickCard } = await load('/src/utils/quickAdd.js');
const hit = (q, ...texts) => !!searcher(q)?.(...texts);

test('apostrophes, accents, dots and spacing don\'t matter', () => {
  for (const q of ['kaisa', "kai'sa", 'kai’sa', 'kai sa', 'KAISA', 'kaisa void', 'kaisa - daughter']) {
    assert.ok(hit(q, "Kai'Sa - Daughter of the Void"), q);
  }
  for (const q of ['dr mundo', 'drmundo', 'dr. mundo']) assert.ok(hit(q, 'Dr. Mundo - Expert'), q);
  assert.ok(hit('kaisa', 'Kai’Sa') && hit('senor', 'Señor') && hit("recall's", 'Recalls'));
});

test('still a search, not a guess', () => {
  assert.ok(hit('aster', 'Master Yi'), 'middle of a word, as before');
  assert.ok(!hit('kaisa', 'Kayle') && !hit('ins', 'In Sand') && !hit('kaisa ahri', "Kai'Sa"));
  assert.equal(searcher("  ' "), null, 'punctuation alone shows everything');
  assert.ok(hit('ogn-001', 'x', 'OGN-001'));
  assert.equal(fold(null), '');
});

test('closest names come first', () => {
  const s = (t) => searchScore(t, 'kaisa');
  assert.deepEqual([s("Kai'Sa"), s("Kai'Sa - Survivor"), s("Fan of Kai'Sa"), s('Ahri')], [0, 1, 2, -1]);
  assert.equal(findQuickCard('kai sa', [{ name: 'Ahri' }, { name: "Kai'Sa - Survivor" }])?.name, "Kai'Sa - Survivor");
});
