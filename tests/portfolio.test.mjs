import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, load } from './helper.mjs';

const { holdings, valueHistory, rangeStart, change, groupHoldings } = await load('/src/utils/portfolio.js');

const make = (id, set) => ({ ...card(id, id, { set }), tcgplayer_id: `t-${id}` });
const cards = [make('a', 'OGN'), make('b', 'OGN'), make('promo', 'OPP'), make('none', 'UNL'), make('unowned', 'UNL')];
const prices = {
  't-a': { normal: { market: 2 }, foil: { market: 6 } },
  't-b': { normal: { market: 1 } },
  't-promo': { normal: { market: 30 }, foil: { market: 30 }, foilOnly: true },
  't-unowned': { normal: { market: 500 } },
};
const own = holdings(cards, { a: 2, b: 1, none: 4 }, { a: 1, promo: 1 }, prices);
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, `${x} is not ${y}`);

const history = {
  v: 1, dates: ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-20'],
  prices: {
    't-a': [100, 150, null, 190],       // doubled since the first day; one gap
    't-promo': [null, null, 3000, 3000], // came out on the 15th
  },
};
const past = valueHistory(history, own.items, prices, '2026-12-20');

test('collection value counts every owned printing, promos included', () => {
  close(own.total, 2 * 2 + 6 + 1 + 30);
  close(own.normalValue, 5);
  close(own.foilValue, 36);
  assert.equal(own.unpriced, 4);
  assert.deepEqual(own.items.map((i) => i.card.id), ['promo', 'a', 'b', 'none']);
});

test('past value follows prices and always ends at today’s value', () => {
  assert.deepEqual(past.dates, history.dates); // today's saved price gives way to the live one
  close(past.totals.at(-1), own.total);
  close(past.lines.get('a')[0], 5);   // $10 of "a" today, at half the price
  close(past.lines.get('a')[2], 7.5); // a gap keeps the last known price
  assert.deepEqual(past.lines.get('promo'), [30, 30, 30, 30]); // a new release is not a gain
  assert.deepEqual(past.lines.get('b'), [1, 1, 1, 1]); // no history: steady
});

test('ranges and groups add up to the same change', () => {
  assert.equal(rangeStart(past.dates, 7), 1);
  assert.equal(rangeStart(past.dates, Infinity), 0);
  const all = change(past.totals, 0);
  close(all.diff, 5);
  const bySet = groupHoldings(own.items, (c) => c.set.set_id, past, 0);
  close(bySet.reduce((s, g) => s + g.diff, 0), all.diff);
  assert.equal(bySet[0].key, 'OPP');
});

test('no history: today only', () => {
  assert.equal(valueHistory(null, own.items, prices, '2026-12-20'), null);
  assert.equal(groupHoldings(own.items, (c) => c.set.set_id, null, 0)[0].diff, 0);
});
