import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helper.mjs';

const F = await load('/src/utils/followEvents.js');
const round = (label, opp, result = null, games = '', table = 4) => ({ label, opp, table: opp ? table : null, result, games });
const player = (name, rounds, more) => ({ name, w: 0, l: 0, d: 0, rank: null, rounds, ...more });
const event = (label, players, more) => ({ id: '123456', play: { live: true, over: false, label, players, ...more } });
const r1 = (result, games) => event('Round 1', [player('Melo', [round('Round 1', 'Kim', result, games)], { you: true }), player('Heebs', [round('Round 1', null, 'W')])]);

test('news is quiet at first, then pairings, results and the end, each told once', () => {
  assert.equal(F.newsOf(r1(), null), null);
  const before = F.seenOf(null);
  assert.equal(F.newsOf({ play: null }, before), null);
  assert.deepEqual(F.newsOf(r1(), before), { title: 'Round 1 is up', lines: ['You vs Kim · table 4', 'Heebs: bye'] });
  assert.equal(F.newsOf(r1(), F.seenOf(r1().play)), null);
  const won = r1('W', 'WLW');
  assert.deepEqual(F.newsOf(won, F.seenOf(r1().play)), { title: 'Round 1 result', lines: ['You beat Kim 2–1'] });
  assert.equal(F.newsOf(won, F.seenOf(won.play)), null);
  const over = event('Round 1', [player('Melo', [round('Round 1', 'Kim', 'W')], { w: 1, rank: 2 })], { live: false, over: true });
  assert.deepEqual(F.newsOf(over, F.seenOf(won.play)), { title: 'Final results', lines: ['Melo: 1–0, 2nd'] });
  assert.equal(F.newsOf(over, F.seenOf(over.play)), null);
});

test('only events close to now are watched, and old or odd follows are dropped', () => {
  const now = Date.parse('2027-01-02T20:00:00Z'), h = 3600e3;
  assert.deepEqual([-20, -1, 0.2, 1].map((x) => F.isOnSoon(now + x * h, now)), [false, true, true, false]);
  assert.deepEqual(F.cleanFollowed({ 123456: now, 223456: now - 100 * h, x: now, 323456: 'soon' }, now), { 123456: now });
  assert.deepEqual(F.cleanFollowed([1], now), {});
});
