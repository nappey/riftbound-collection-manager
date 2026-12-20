import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, load } from './helper.mjs';

const { playRates, countMain, diffLists, adjustNodeCard } = await load('/src/utils/deckBuilds.js');

const node = (id, kind = 'build', extra = {}) => ({ id, kind, name: id, ...extra });
const nodes = [node('core', 'core'), node('b1'), node('b2'), node('b3'), node('old', 'build', { status: 'retired' }), node('memo', 'note')];
const lists = new Map([
  ['core', { main: { staple: 3, dud: 2, low: 1 } }],
  ['b1', { main: { staple: 3, hot: 3, low: 3 }, sideboard: { tech: 2 } }],
  ['b2', { main: { staple: 3, hot: 2, low: 2, dud: 1 }, sideboard: { tech: 1 } }],
  ['b3', { main: { staple: 3, low: 2, solo: 1 }, sideboard: { hot: 1 } }],
  ['old', { main: { junk: 3 } }],
  ['memo', null],
]);
const by = (rows) => Object.fromEntries(rows.map(r => [r.id, r]));

test('play rates count builds only: not the core, notes or retired builds', () => {
  const { builds, rows } = playRates(nodes, lists);
  assert.deepEqual(builds.map(b => b.id), ['b1', 'b2', 'b3']);
  assert.equal(by(rows).junk, undefined);
  assert.equal(playRates(nodes, lists, { includeRetired: true }).builds.length, 4);
});

test('averages: over every build, and over the builds that play it', () => {
  const r = by(playRates(nodes, lists).rows).hot;
  assert.equal(r.n, 2);
  assert.equal(r.share, 2 / 3);
  assert.equal(r.avg, 5 / 3);
  assert.equal(r.avgPlayed, 2.5);
  assert.deepEqual(r.per, [3, 2, 0]);
});

test('flags: missing from core, core plays fewer, rarely played', () => {
  const r = by(playRates(nodes, lists).rows);
  assert.equal(r.hot.flag, 'missing');
  assert.equal(r.low.flag, 'more');
  assert.equal(r.dud.flag, 'rare');
  assert.equal(r.staple.flag, null);
  assert.equal(r.solo.flag, null);
});

test('sideboards count only when asked', () => {
  assert.equal(by(playRates(nodes, lists).rows).tech, undefined);
  const r = by(playRates(nodes, lists, { sideboard: true }).rows);
  assert.equal(r.tech.share, 2 / 3);
  assert.equal(r.hot.share, 1);
});

test('one build is not enough to flag anything', () => {
  assert.ok(playRates([nodes[0], nodes[1]], lists).rows.every(r => r.flag === null));
});

test('battlefields do not count toward the main deck', () => {
  const cards = new Map([card('u', 'U'), card('b', 'B', { type: 'Battlefield' })].map(c => [c.id, c]));
  assert.equal(countMain({ u: 3, b: 1 }, cards), 3);
});

test('diffLists reports swaps per zone', () => {
  const d = diffLists({ main: { a: 2 } }, { main: { a: 1, b: 1 }, sideboard: { c: 1 } });
  assert.deepEqual(d.main, { adds: [['b', 1]], cuts: [['a', 1]] });
  assert.deepEqual(d.sideboard.adds, [['c', 1]]);
});

test('editing the loaded build changes the live deck, others their own list', () => {
  const deck = { main: { a: 1 }, builds: { activeId: 'b1', nodes: [node('b1'), node('b2', 'build', { list: { main: {} } })] } };
  assert.equal(adjustNodeCard(deck, 'b1', 'main', 'a', 1).main.a, 2);
  const other = adjustNodeCard(deck, 'b2', 'main', 'a', 5);
  assert.equal(other.main.a, 1);
  assert.equal(other.builds.nodes[1].list.main.a, 3);
});
