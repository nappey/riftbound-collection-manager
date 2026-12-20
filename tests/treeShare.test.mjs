import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, load } from './helper.mjs';

const { treePayload, readTree } = await load('/src/utils/treeShare.js');
const { encodeShare, decodeShare } = await load('/src/utils/shareLink.js');
const { applyBatch } = await load('/src/utils/deckRules.js');

let n = 0;
const opts = { gameId: 'riftbound', hasCard: (id) => ['a', 'b', 'leg', 'opp'].includes(id), newId: () => `new${++n}` };
const list = (main) => ({ main, sideboard: {}, bench: {}, runes: { Fury: 6 }, championId: null });
const deck = {
  name: 'Tree', notes: 'hi', bonusLegendIds: [], matches: [{ result: 'W' }], log: [{ text: 'secret' }],
  siding: [{ id: 's', oppLegendId: 'opp', buildId: 'b1', out: { a: 1 }, in: { b: 1 } }],
  builds: { activeId: 'b1', nodes: [
    { id: 'c', kind: 'core', name: 'Core', notes: 'why', parents: [], x: 1, y: 2 },
    { id: 'b1', kind: 'build', name: 'One', parents: ['c'], x: 3, y: 4, tags: ['fun'], status: 'ready' },
    { id: 'note', kind: 'note', name: 'N', notes: 'text', parents: ['b1'], x: 0, y: 0 },
  ] },
};
const lists = new Map([['c', list({ a: 3 })], ['b1', list({ a: 3, b: 2 })]]);

test('a build tree survives a share link, without matches or the log', async () => {
  const p = treePayload({ gameId: 'riftbound', deck, identityIds: ['leg'], lists });
  assert.doesNotMatch(JSON.stringify(p), /secret|matches/);
  const t = readTree(await decodeShare(await encodeShare(p)), opts);
  assert.equal(t.name, 'Tree');
  assert.deepEqual(t.builds.nodes.map(x => [x.kind, x.name]), [['core', 'Core'], ['build', 'One'], ['note', 'N']]);
  assert.deepEqual(t.active.list.main, { a: 3, b: 2 });
  assert.deepEqual(t.active.parents, [t.builds.nodes[0].id]);
  assert.equal(t.siding[0].buildId, t.active.id);
  assert.equal(t.builds.nodes[1].status, 'ready');
  assert.equal(t.skipped, 0);
});

test('a bad tree is refused or cleaned up', () => {
  const base = { v: 1, kind: 'build-tree', g: 'riftbound', n: 'x', id: ['leg', 5, 'nope'], a: 'q' };
  assert.equal(readTree({ ...base, g: 'another-game', nodes: [] }, opts), null);
  assert.equal(readTree({ ...base, nodes: [] }, opts), null);
  assert.equal(readTree(null, opts), null);
  const t = readTree({ ...base, nodes: [
    { id: 'p', kind: 'build', name: 'P', parents: ['q'], x: 'far', list: { main: { a: 1e9, b: -2, zzz: 1, __proto__: 4 } } },
    { id: 'q', kind: 'build', name: 'Q', parents: ['p', 'missing', 'q'], list: null },
    { id: 'z', kind: 'script', name: 'no' },
  ] }, opts);
  assert.deepEqual(t.identityIds, ['leg']);
  assert.equal(t.builds.nodes.length, 2);
  const [p, q] = t.builds.nodes;
  assert.deepEqual(p.list.main, { a: 60 });
  assert.equal(p.x, 0);
  assert.equal(p.parents.length + q.parents.length, 1); // the loop is broken
  assert.equal(t.skipped, 1);
});

test('changing several cards at once keeps to the limits', () => {
  const R = { copyCap: () => 3, sideboardMax: 2 };
  const byId = new Map([['a', card('a', 'A')], ['b', card('b', 'B')]]);
  const d = { main: { a: 3, b: 1 }, sideboard: {}, bench: { b: 3 }, tags: {}, championId: 'a' };
  const picks = [{ zone: 'main', id: 'a', n: 3 }, { zone: 'main', id: 'b', n: 1 }];
  const side = applyBatch(d, picks, { kind: 'move', to: 'sideboard' }, R, byId);
  assert.deepEqual([side.done, side.skipped], [2, 2]); // the sideboard only had two slots
  assert.deepEqual(side.deck.main, { a: 1, b: 1 });
  assert.equal(side.deck.championId, 'a');
  const bench = applyBatch(d, picks, { kind: 'move', to: 'bench' }, R, byId);
  assert.deepEqual(bench.deck.bench, { a: 3, b: 3 });
  assert.deepEqual(bench.deck.main, { b: 1 });
  assert.equal(bench.deck.championId, null); // it left the main deck
  assert.deepEqual(applyBatch(d, picks, { kind: 'remove' }, R, byId).deck.main, {});
  assert.deepEqual(applyBatch(d, picks, { kind: 'tag', tag: 'flex' }, R, byId).deck.tags, { a: 'flex', b: 'flex' });
  assert.deepEqual(d.main, { a: 3, b: 1 }); // the original is untouched
});
