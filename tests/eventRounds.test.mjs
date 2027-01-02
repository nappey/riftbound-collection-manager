import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helper.mjs';

const R = await load('/src/utils/eventRounds.js');
const T = await load('/src/utils/teamEvents.js');
const P = await load('/src/utils/playRiftbound.js');
const NOW = Date.parse('2027-01-02T20:00:00Z');
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const WHO = { 1: 'FF Melo', 2: 'Kim', 3: 'FF Heebs', 4: 'Lee', 5: 'FF Appy' };
const out = (id, outcome) => ({ esportsTeamId: id, outcome });
const other = { WIN: 'LOSS', LOSS: 'WIN', TIE: 'TIE' };
// match('1', '2', 'WIN', ['WIN', 'LOSS', 'WIN']): from the first player's side
const match = (a, b, result, games = [], table = 1) => ({
  tableNumber: table, teams: [a, b].map((id) => ({ esportsTeamId: id, players: [{ id, displayName: WHO[id] }] })),
  teamOutcomes: result && [out(a, result), out(b, other[result])], games: games.map((g, i) => ({ number: i + 1, teamOutcomes: [out(a, g), out(b, other[g])] })).reverse(),
});
const place = (...ids) => ids.map((id, i) => ({ esportsTeamId: id, rank: i + 1 }));
const round = (n, matches, more) => ({ roundNumber: n, status: 'FINALIZED', startedAt: ago(200 - n * 70), roundDuration: 50, matches, byeTeamIds: [], ...more });
const tournament = (rounds, more) => ({
  id: '123456', name: 'Night', startsAt: ago(140), config: { roundCount: 3 }, stages: [{ sections: [{ type: 'SWISS', rounds }] }],
  tournamentParticipants: Object.entries(WHO).map(([id, displayName]) => ({ esportsTeamId: id, status: id === '5' ? 'DROPPED' : 'ACTIVE', player: { id, displayName } })), ...more,
});
const one = round(1, [match('1', '2', 'WIN', ['WIN', 'LOSS', 'WIN']), match('4', '5', 'TIE')], { byeTeamIds: ['3'], endOfRoundStandings: place('1', '3', '4', '5', '2') });
const two = round(2, [match('3', '1', null, ['WIN'], 4)], { status: 'IN_PROGRESS', startedAt: ago(20) });
const play = (t, now = NOW) => R.playOf(t, (n) => P.teammateName(n), now);

test('a round being played: results so far, byes, draws, drops and the clock', () => {
  const p = play(tournament([two, one])); // rounds can come in any order
  assert.deepEqual([p.live, p.over, p.label, p.n, p.of], [true, false, 'Round 2', 2, 3]);
  assert.deepEqual(p.players.map((x) => [x.name, x.w, x.l, x.d, x.dropped, x.rank]), [['Heebs', 1, 0, 0, false, null], ['Melo', 1, 0, 0, false, null], ['Appy', 0, 0, 1, true, null]]);
  assert.deepEqual(p.players[0].rounds, [
    { label: 'Round 1', opp: null, table: null, result: 'W', games: '' }, { label: 'Round 2', opp: 'FF Melo', table: 4, result: null, games: 'W' }]);
  assert.equal(p.players[1].rounds[0].games, 'WLW');
  const clean = R.cleanPlay(JSON.parse(JSON.stringify(p)));
  assert.equal(R.minutesLeft(clean, NOW), 30);
  assert.deepEqual(R.cleanPlay(clean), clean); // teammates' copies are cleaned twice
});

test('an event is over after its last round, or once it goes quiet', () => {
  const done = [one, { ...two, matches: [match('3', '1', 'WIN')], status: 'FINALIZED', endOfRoundStandings: place('3', '1', '4', '2', '5') }];
  const between = play(tournament(done));
  assert.deepEqual([between.live, between.over, between.done, between.players[0].rank], [true, false, true, 1]);
  const end = play(tournament(done, { config: { roundCount: 2 } }));
  assert.deepEqual([end.live, end.over], [false, true]);
  assert.equal(play(tournament([one, two]), NOW + 6 * 3600e3).live, false);
  assert.equal(play(tournament([])), null); // not paired yet
});

test('a top cut comes after Swiss, and its rounds are named', () => {
  const swiss = { sections: [{ type: 'SWISS', rounds: [one] }] }, config = { roundCount: 1, structure: 'SWISS_PLUS_SINGLE_ELIM' };
  assert.equal(play(tournament([], { config, stages: [swiss] })).over, false);
  const cut = (rounds) => play(tournament([], { config, stages: [swiss, { sections: [{ type: 'SINGLE_ELIM', rounds }] }] }));
  const semis = round(1, [match('1', '2', 'WIN'), match('3', '4', 'WIN')]);
  assert.deepEqual([cut([semis]).label, cut([semis]).over], ['Semifinals', false]);
  const all = cut([semis, round(2, [match('1', '3', 'LOSS')])]);
  assert.deepEqual([all.label, all.n, all.over, all.players.find((p) => p.name === 'Heebs').w], ['Final', 3, true, 3]);
});

test('odd shapes are dropped', () => {
  assert.equal(R.cleanPlay('x'), null);
  const p = R.cleanPlay({ live: true, label: 'Round 1', players: [{ name: 'Melo', w: -1, rounds: [{ opp: {}, result: 'Z', games: '<b>' }] }, { w: 1 }, null] });
  assert.deepEqual(p.players, [{ name: 'Melo', w: 0, l: 0, d: 0, rank: null, dropped: false, rounds: [{ label: '', opp: null, table: null, result: null, games: '' }] }]);
});

test('started events come back to the list, and finished ones become results', () => {
  const at = (id, t, hoursAgo) => T.cleanTeamEvents({ events: [{ id, name: id, startsAt: new Date(NOW - hoursAgo * 3600e3).toISOString(), players: [], play: play(t) }] }, 'FF Melo')[0];
  const on = at('on', tournament([one, two]), 2), past = at('past', tournament([one], { config: { roundCount: 1 } }), 48);
  assert.equal(on.play.players.find((p) => p.name === 'Melo').you, true);
  assert.deepEqual(T.withPlay([], [on, past], NOW).map((e) => e.id), ['on']);
  assert.deepEqual(T.pairingNow([past, on], 'FF Heebs'), { label: 'Round 2', opp: 'FF Melo', table: 4, result: null, games: 'W' });
  assert.equal(T.pairingNow([on], 'Appy'), null); // dropped before this round
  const mine = { person: { id: 'u1', name: 'Melo' }, event: { id: 'e1', teamId: 'past', ts: 1, rounds: [] }, w: 1, l: 0, d: 0 };
  const rows = T.withFetched([mine], [on, past], [{ id: 'u1', name: 'Melo' }, { id: 'u2', name: 'ff heebs', avatar: 'a' }]);
  assert.deepEqual(rows.map((r) => [r.person.id, r.person.name, r.event.id]), [['u2', 'ff heebs', 'past'], [null, 'Appy', 'past'], ['u1', 'Melo', 'e1']]); // your own record stands
});
