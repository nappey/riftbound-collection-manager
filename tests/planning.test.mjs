import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, load } from './helper.mjs';

const { matchupBoard, tone, seriesState, deckRecord, recordText, winPct } = await load('/src/utils/matchups.js');
const { compareZone, averageCost } = await load('/src/utils/compareLists.js');
const { deckWants, buyList, contested, moveList } = await load('/src/utils/deckPlanner.js');
const { parseQuickAdd, findQuickCard } = await load('/src/utils/quickAdd.js');
const { addDay, emptyHistory, seriesFor, priceChange, priceMoves } = await load('/src/utils/priceHistory.js');

const { inPriceRange, priceRangeLabel } = await load('/src/utils/analysis.js');

test('price filter: open ends, swapped ends, unpriced cards', () => {
  assert.equal(inPriceRange(null, '', ''), true);
  assert.equal(inPriceRange(null, '1', ''), false); // no price can't match a range
  assert.deepEqual([0.99, 1, 5, 5.01].map(p => inPriceRange(p, '1', '5')), [false, true, true, false]);
  assert.equal(inPriceRange(3, '5', '1'), true); // typed the wrong way round
  assert.equal(inPriceRange(0, '', '0'), true); // 0 is a limit, not "empty"
  assert.equal(inPriceRange(30, '20', ''), true);
  assert.deepEqual([priceRangeLabel('', ''), priceRangeLabel('1', '5'), priceRangeLabel('5', '1'), priceRangeLabel('20', ''), priceRangeLabel('', '2'), priceRangeLabel('', '0.99')],
    ['', '$1–$5', '$1–$5', '$20+', 'Up to $2', 'Under $1']);
});

const m = (result, oppLegendId, buildId, ts = 1) => ({ result, oppLegendId, buildId, ts });

test('matchup board: records per build and opponent', () => {
  const b = matchupBoard([m('W', 'vi', 'a'), m('L', 'vi', 'a'), m('W', 'vi', 'b'), m('W', 'ahri', 'gone'), m('W', 'vi', null)],
    [{ id: 'a', name: 'Aggro' }, { id: 'b', name: 'Mid' }, { id: 'c', name: 'Unplayed' }]);
  assert.deepEqual(b.opps, ['vi', 'ahri']); // most played first
  assert.deepEqual(b.rows.map(r => r.name), ['Aggro', 'Mid', 'No build set']); // a deleted build's games aren't lost
  assert.deepEqual([b.rows[0].byOpp.get('vi').w, b.rows[0].byOpp.get('vi').l], [1, 1]);
  assert.equal(b.all.total.w, 4);
  assert.equal(matchupBoard([m('W', 'vi', null)]).rows[0].name, 'This deck');
});

test('matchup board: small samples stay neutral', () => {
  assert.equal(tone({ w: 2, l: 0 }), 'few');
  assert.equal(tone({ w: 2, l: 1 }), 'good');
  assert.equal(tone({ w: 1, l: 2 }), 'bad');
  assert.equal(tone({ w: 2, l: 2 }), 'even');
});

test('best of three ends at two wins; deck record knows the last game', () => {
  assert.equal(seriesState(['W', 'L'], 3).winner, null);
  assert.equal(seriesState(['W', 'L', 'L'], 3).winner, 'L');
  assert.equal(seriesState(['W'], 1).winner, 'W');
  assert.deepEqual(deckRecord({ matches: [m('W', 'x', null, 5), m('L', 'x', null, 9)] }), { w: 1, l: 1, d: 0, n: 2, last: 9 });
  assert.equal(deckRecord({}).last, null);
});

test('draws are kept apart from losses, and leave the win rate alone', () => {
  const all = matchupBoard([m('W', 'vi', null), m('D', 'vi', null), m('D', 'vi', null)]).all;
  assert.deepEqual([all.total.w, all.total.l, all.total.d], [1, 0, 2]);
  assert.equal(winPct(all.total), 100);
  assert.equal(recordText(all.total), '1–0–2');
  assert.equal(recordText({ w: 2, l: 1, d: 0 }), '2–1');
  assert.equal(tone(matchupBoard([m('D', 'vi'), m('D', 'vi'), m('D', 'vi')]).all.total), 'even');
  assert.equal(seriesState(['D', 'W'], 3).winner, null);
});

test('comparing lists splits shared copies from extras', () => {
  const c = compareZone({ a: 3, b: 2 }, { a: 1, c: 1 });
  assert.deepEqual(c, { onlyA: [['a', 2], ['b', 2]], onlyB: [['c', 1]], shared: [['a', 1]], a: 5, b: 2 });
  assert.equal(averageCost({ a: 3, b: 1, hall: 1 }, (id) => ({ a: 2, b: 6 }[id])), 3);
  assert.equal(averageCost({}, () => 1), null);
});

test('planner: shared cards count once, or per deck when all stay built', () => {
  const A = deckWants({ id: 'A', name: 'A', main: { x: 3, y: 1 }, sideboard: { x: 1 }, bench: { z: 3 } }, ['legend']);
  const B = deckWants({ id: 'B', name: 'B', main: { x: 2 }, sideboard: {} });
  assert.deepEqual(A.cards, { x: 4, y: 1, legend: 1 }); // the bench isn't counted
  const owned = (id) => ({ x: 4, y: 0, legend: 1 }[id] ?? 0);
  const short = (rows) => Object.fromEntries(rows.filter(r => r.short).map(r => [r.id, r.short]));
  assert.deepEqual(short(buyList([A, B], owned)), { y: 1 });
  assert.deepEqual(short(buyList([A, B], owned, { together: true })), { x: 2, y: 1 });
  assert.deepEqual(contested([A, B], owned).map(r => r.id), ['x']);
  assert.deepEqual(moveList(A, B, owned), [{ id: 'x', qty: 2 }]);
  assert.deepEqual(moveList(A, B, () => 6), []); // spares cover it
});

test('quick add reads a count, a card and a zone', () => {
  assert.deepEqual(parseQuickAdd('3 tideturner side'), { qty: 3, name: 'tideturner', zone: 'sideboard' });
  assert.deepEqual(parseQuickAdd('2x get excited to bench'), { qty: 2, name: 'get excited', zone: 'bench' });
  assert.deepEqual(parseQuickAdd('-1 gust'), { qty: -1, name: 'gust', zone: 'main' });
  assert.deepEqual(parseQuickAdd('gust sb'), { qty: 1, name: 'gust', zone: 'sideboard' });
  for (const plain of ['gust', 'potion b', '', '3', 'side', '0 gust']) assert.equal(parseQuickAdd(plain), null, plain);
});

test('quick add finds the closest card name', () => {
  const pool = [card('1', 'Jinx - Rebel'), card('2', 'Get Excited!'), card('3', 'Tideturner'), card('4', 'Tide'), card('5', "Vi's Gauntlet")];
  assert.equal(findQuickCard('tide', pool).id, '4');
  assert.equal(findQuickCard('tidet', pool).id, '3');
  assert.equal(findQuickCard('jinx reb', pool).id, '1');
  assert.equal(findQuickCard('vis gaunt', pool).id, '5');
  assert.equal(findQuickCard('zzz', pool), null);
});

test('price history: adding days, thinning old ones, and changes', () => {
  let h = emptyHistory();
  const at = (i) => new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10);
  for (let i = 0; i < 400; i++) h = addDay(h, at(i), { 7: { normal: { market: 1 + i / 100 } }, 8: { foil: { market: 5 } } });
  assert.ok(h.dates.length < 90, `kept ${h.dates.length}`);
  assert.equal(h.dates.at(-1), at(399));
  assert.equal(h.dates.filter(d => d >= at(364)).length, 36); // recent days are all there
  assert.ok(h.dates[0] >= at(29)); // nothing older than the limit
  assert.equal(h.prices[7].length, h.dates.length);
  const again = addDay(h, at(399), { 7: { normal: { market: 9 } } });
  assert.equal(again.dates.length, h.dates.length); // same day replaces
  assert.equal(seriesFor(again, 7).at(-1).price, 9);
  assert.equal(seriesFor(again, 8).at(-1).date, at(398)); // a missing price leaves a gap
  const c = priceChange(h, 7, 7);
  assert.equal(c.since, at(392));
  assert.ok(Math.abs(c.diff - 0.07) < 1e-9);
  assert.equal(priceChange(h, 99, 7), null);
  const moves = priceMoves(h, [{ card: { tcgplayer_id: 7 }, qty: 3 }, { card: { tcgplayer_id: 8 }, qty: 1 }], 30);
  assert.equal(moves.rows.length, 1);
  assert.ok(Math.abs(moves.total.diff - 0.9) < 1e-9);
});
