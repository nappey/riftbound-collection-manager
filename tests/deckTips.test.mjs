import test from 'node:test';
import assert from 'node:assert/strict';
import { deckTips, placeTip } from '../src/utils/deckTips.js';

const was = { filter: '', cards: 3, canRedo: false, stage: 'cards', view: 'build', pane: 'cards' };
const did = { search: { filter: 'gu' }, add: { cards: 4 }, move: { canRedo: true }, parts: { stage: 'battlefields' }, builds: { view: 'builds' }, deck: { pane: 'deck' } };

test('each tip is ticked off by trying it, and only then', () => {
  for (const phone of [false, true]) {
    for (const t of deckTips(phone)) {
      assert.equal(!!t.tryIt, !!t.done, t.id);
      if (!t.done) continue;
      assert.equal(t.done(was, was), false, t.id);
      assert.equal(t.done(was, { ...was, ...did[t.id] }), true, t.id);
    }
  }
});

test('a tip sits beside what it points at, on screen and not over it', () => {
  const box = { w: 300, h: 200 }, screen = { w: 1200, h: 800 };
  for (const t of [{ left: 10, top: 10, right: 400, bottom: 50 }, { left: 1100, top: 20, right: 1190, bottom: 60 }, { left: 800, top: 0, right: 1200, bottom: 800 }, { left: 0, top: 740, right: 1200, bottom: 800 }]) {
    const p = placeTip(t, box, screen);
    assert.ok(p.left >= 0 && p.top >= 0 && p.left + box.w <= screen.w && p.top + box.h <= screen.h);
    assert.ok(p.left >= t.right || p.left + box.w <= t.left || p.top >= t.bottom || p.top + box.h <= t.top);
  }
  assert.deepEqual(placeTip({ left: 10, top: 100, right: 300, bottom: 140 }, box, screen, 'right'), { left: 312, top: 100 });
  assert.deepEqual(placeTip({ left: 10, top: 100, right: 300, bottom: 140 }, box, { w: 375, h: 740 }, 'corner'), { left: 63, top: 528 });
  assert.deepEqual(placeTip(null, box, screen), { left: 888, top: 588 });
});
