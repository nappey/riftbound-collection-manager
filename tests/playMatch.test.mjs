import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, load } from './helper.mjs';

const P = await load('/src/utils/playMatch.js');
const start = (bestOf) => P.startGame({ ...P.freshMatch(bestOf), opp: 'leg' });

test('the first point starts the clock, scores stay in range, and pausing keeps the time', () => {
  let m = P.score(start(1), 'me', -1, 8, 1000);
  assert.equal(m.game.me, 0);
  for (let i = 0; i < 10; i++) m = P.score(m, 'me', 1, 8, 5000);
  assert.equal(m.game.me, 8);
  assert.equal(P.elapsed(m.game, 61000), 60000);
  m = P.toggleClock(m, 61000);
  assert.equal(P.elapsed(m.game, 999000), 60000);
  m = P.score(m, 'them', 1, 8, 999000);
  assert.equal(m.game.since, null, 'a point does not restart a paused clock');
});

test('a best of three goes ready → play → ready → done, and undo brings the game back', () => {
  let m = { ...P.freshMatch(3), opp: 'leg' };
  assert.equal(P.phase(m), 'ready');
  m = P.score(P.startGame(m), 'me', 8, 8, 1000);
  assert.equal(P.phase(m), 'play');
  m = P.endGame(m, 'W', 61000);
  assert.equal(P.phase(m), 'ready');
  m = P.endGame(P.startGame(m), 'W', 70000);
  assert.equal(P.phase(m), 'done');
  m = P.undoGame(P.undoGame(m));
  assert.equal(P.phase(m), 'play');
  assert.equal(m.game.me, 8);
  assert.equal(P.elapsed(m.game, 1e9), 60000);
});

test('history records keep only what was tracked', () => {
  const quick = P.endGame(start(1), 'L', 0);
  assert.deepEqual(P.toRecord(quick, 'L'), { oppLegendId: 'leg', result: 'L', dice: null });
  let m = P.setGame(start(3), { dice: 'W', mine: 'bf1' });
  m = P.endGame(P.score(m, 'me', 8, 8, 1000), 'W', 61000);
  m = P.endGame(P.startGame(m), 'L', 61000);
  m = P.endGame(P.startGame(m), 'W', 61000);
  assert.deepEqual(P.toRecord({ ...m, note: ' close ' }, 'W'), {
    oppLegendId: 'leg', result: 'W', dice: 'W', note: 'close', games: 'WLW', durationMs: 60000,
    gameLog: [{ r: 'W', score: [8, 0], dice: 'W', mine: 'bf1' }, { r: 'L' }, { r: 'W' }],
  });
});

test('matches are kept per deck, and a round from the old tournament mode carries on', () => {
  const old = JSON.stringify({ deckId: 'a', opp: 'leg', bestOf: 3, games: ['W'], rolls: ['L', 'W'], note: 'n' });
  const m = P.readMatch(old, 'a');
  assert.equal(P.phase(m), 'ready');
  assert.deepEqual([m.games[0].r, m.games[0].dice, m.game.dice, m.note], ['W', 'L', 'W', 'n']);
  const both = P.writeMatch(old, 'b', start(1));
  assert.equal(P.readMatch(both, 'a').games.length, 1);
  assert.equal(P.readMatch(both, 'b').game.on, true);
  assert.equal(P.readMatch(P.writeMatch(both, 'b', P.freshMatch()), 'b'), null);
  for (const bad of [null, '', '{', '[]', '{"decks":{"a":5}}']) assert.equal(P.readMatch(bad, 'a'), null);
});

test('legends you have faced most come first', () => {
  const ls = [card('1', 'Ahri'), card('2', 'Jinx'), card('3', 'Annie')];
  assert.deepEqual(P.byFaced(ls, [{ oppLegendId: '2' }]).map(x => x.card.name), ['Jinx', 'Ahri', 'Annie']);
});
