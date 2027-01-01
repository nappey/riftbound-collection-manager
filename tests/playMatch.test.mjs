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

const MIN = 60000;
const timed = (bestOf, minutes = 60) => P.startGame({ ...P.freshMatch(bestOf, minutes), opp: 'leg' }, 1000);

test('the round clock starts with game 1, keeps going between games, pauses, and can be matched to the wall', () => {
  let m = timed(3);
  assert.equal(P.clockLeft(m, 1000 + 10 * MIN), 50 * MIN);
  m = P.startGame(P.endGame(m, 'W', 1000 + 10 * MIN), 1000 + 15 * MIN);
  assert.equal(P.clockLeft(m, 1000 + 20 * MIN), 40 * MIN);
  m = P.nudgeClock(P.runClock(m, false, 1000 + 20 * MIN), -MIN);
  assert.equal(P.clockLeft(m, 1e12), 39 * MIN);
  assert.equal(P.timeUp(P.runClock(m, true, 5), 5 + 39 * MIN), true);
  assert.equal(P.clockLeft(P.startGame(P.freshMatch(3)), 5), null, 'no clock unless asked for');
});

test('after time no new game starts: more games wins it, level is a draw', () => {
  const late = 1000 + 61 * MIN;
  let m = P.endGame(timed(3), 'W', 1000 + 30 * MIN);
  assert.equal(P.phase(m), 'ready');
  m = P.startGame(m, 1000 + 31 * MIN);
  assert.equal(P.outcome(P.endGame(m, 'D', late)), 'W', '1–0 with a drawn game 2');
  const level = P.endGame(m, 'L', late);
  assert.deepEqual([P.phase(level), P.outcome(level)], ['done', 'D']);
  assert.deepEqual([P.toRecord(level, 'D').games, P.toRecord(level, 'D').result], ['WL', 'D']);
  const back = P.undoGame(level);
  assert.deepEqual([P.phase(back), back.games.length], ['play', 1]);
});

test('a drawn game before time does not end a best of three, but ends a single game', () => {
  const m = P.endGame(timed(3), 'D', 2000);
  assert.equal(P.phase(m), 'ready');
  const one = P.endGame(P.score(start(1), 'me', 5, 8, 1), 'D', 2);
  assert.equal(P.outcome(one), 'D');
  assert.deepEqual(P.toRecord(one, 'D').score, [5, 0]);
});

test('ending a match by hand can be undone without losing the game under way', () => {
  const m = P.score(timed(3), 'me', 4, 8, 2000);
  const ended = P.endMatch(m, 'D', 3000);
  assert.equal(P.phase(ended), 'done');
  assert.equal(P.undoGame(ended).game.me, 4);
  assert.equal(P.endMatch(P.score(start(1), 'me', 5, 8, 1), 'W', 2).games[0].me, 5, 'a single game keeps its score');
});

test('the clock and a drawn ending survive a reload', () => {
  const m = P.endMatch(P.endGame(timed(3), 'D', 2000), 'D', 3000);
  const back = P.readMatch(P.writeMatch(null, 'a', m), 'a');
  assert.deepEqual([back.clock, back.ended, back.games[0].r], [m.clock, { r: 'D', withGame: false }, 'D']);
});
