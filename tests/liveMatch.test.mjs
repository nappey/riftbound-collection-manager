import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helper.mjs';

const P = await load('/src/utils/playMatch.js');
const L = await load('/src/utils/liveMatch.js');
const base = { gameId: 'riftbound', event: { name: 'Nexus Night' }, rounds: [{ result: 'W' }, { result: 'L' }], legendId: 'jinx' };
const pause = (ms) => new Promise(r => setTimeout(r, ms));
// The same status, as the database hands it to a teammate.
const row = (s) => L.cleanLive({ user_id: 'u', game_id: s.gameId, event_name: s.event, round: s.round, wins: s.wins, losses: s.losses, legend_id: s.legendId,
  opp_id: s.oppId, best_of: s.bestOf, games: s.games, playing: s.playing, me: s.me, them: s.them, turn: s.turn, updated_at: '2027-01-01T00:00:00Z' });

test('a round is followed from pairing to result', () => {
  let m = P.freshMatch(3);
  const see = () => { const s = row(L.liveStatus({ ...base, m })); return [L.liveStage(s).kind, L.liveStage(s).text, s.me, s.them]; };
  assert.deepEqual(see(), ['between', 'Waiting for round 3', 0, 0]);
  m = { ...m, opp: 'ahri' };
  assert.deepEqual(see(), ['ready', 'About to start', 0, 0]);
  m = P.score(P.startGame(m), 'me', 2, 8, 1);
  assert.deepEqual(see(), ['playing', 'Game 1 · turn 1', 2, 0]);
  m = P.endGame(m, 'W', 2);
  assert.deepEqual(see(), ['ready', 'Siding for game 2', 0, 0]);
  m = P.endGame(P.startGame(m), 'W', 3);
  assert.deepEqual(see(), ['done', 'Won the round', 0, 0]);
  const s = L.liveStatus({ ...base, m: null });
  assert.deepEqual([s.round, s.wins, s.losses, s.oppId], [3, 1, 1, null]);
});

test('nothing unsafe gets through from a teammate', () => {
  const s = L.cleanLive({ user_id: 'u', event_name: { a: 1 }, opp_id: 'x'.repeat(99), games: 'WLWLWL', me: -4, them: '8', turn: 1e9, playing: true, updated_at: 'nope' });
  assert.deepEqual([s.event, s.oppId, s.games, s.me, s.them, s.turn, s.playing, s.at], ['', null, '', 0, 0, 1, false, 0]);
});

test('quick taps go out as one update, and the same status is not sent twice', async () => {
  const sent = [];
  const p = L.createPublisher(async (s) => { sent.push(s); }, { wait: 10 });
  p.set({ n: 1 }); p.set({ n: 2 }); p.set({ n: 3 });
  await pause(30);
  p.set({ n: 3 });
  await pause(30);
  assert.deepEqual(sent, [{ n: 3 }]);
  p.set({ n: 4 }); p.set(null);
  await pause(30);
  assert.deepEqual(sent, [{ n: 3 }, null]);
});

test('a failed update is tried again with the newest status, unless trying again is pointless', async () => {
  const sent = [], states = [];
  let fail = true;
  const p = L.createPublisher(async (s) => { if (fail) throw new Error('offline'); sent.push(s); }, { wait: 5, retry: 20, onState: (x) => states.push(x) });
  p.set({ n: 1 });
  await pause(12);
  p.set({ n: 2 }); fail = false;
  await pause(50);
  assert.deepEqual([sent, states], [[{ n: 2 }], ['offline', 'live']]);
  let tries = 0;
  const q = L.createPublisher(async () => { tries += 1; throw Object.assign(new Error(), { final: true }); }, { wait: 5, retry: 5 });
  q.set({ n: 1 });
  await pause(40);
  q.set({ n: 1 });
  await pause(20);
  assert.equal(tries, 1);
});

test('a drawn round shows in the record without a new database column', () => {
  const m = P.endMatch(P.endGame(P.startGame({ ...P.freshMatch(3), opp: 'ahri' }), 'W', 1), 'D', 2);
  const s = row(L.liveStatus({ ...base, m }));
  assert.deepEqual([s.round, s.wins, s.losses, s.draws, s.oppId], [4, 1, 1, 1, null]);
  const on = L.liveStatus({ ...base, m: P.endGame(P.startGame({ ...P.freshMatch(3), opp: 'ahri' }), 'D', 1) });
  assert.match(on.games, /^[WL]{0,3}$/);
});
