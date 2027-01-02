import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helper.mjs';

const E = await load('/src/utils/events.js');
const m = (id, result, eventId, round) => ({ id, result, oppLegendId: 'vi', buildId: 'b1', eventId, round, ts: round });
const deck = () => ({ id: 'a', matches: [m('m1', 'W', 'e1', 1), m('m2', 'D', 'e1', 2), m('m3', 'L')], events: [{ id: 'e1', name: 'Nexus', ts: 5 }], activeEventId: 'e1' });

test('events are listed across decks, newest first, with their records', () => {
  const list = E.listEvents([deck(), { id: 'b', events: [{ id: 'e2', name: 'Regional', ts: 9 }] }, { id: 'c' }]);
  assert.deepEqual(list.map(x => [x.event.id, x.w, x.l, x.d, x.running]), [['e2', 0, 0, 0, false], ['e1', 1, 0, 1, true]]);
});

test('starting an event ends the one under way; resuming brings it back', () => {
  let d = E.startEvent(deck(), { id: 'e2', name: 'Two', ts: 7 });
  assert.equal(E.runningEvent(d).id, 'e2');
  assert.equal(d.events[0].endedAt, 7);
  assert.equal(E.runningEvent(E.endEvent(d, 8)), null);
  d = E.resumeEvent(d, 'e1', 9);
  assert.deepEqual([E.runningEvent(d).id, d.events[0].endedAt, d.events[1].endedAt], ['e1', undefined, 9]);
  assert.equal(E.runningEvent(E.startEvent({ id: 'new' }, { id: 'x', name: 'X', ts: 1 })).id, 'x', 'a deck that never had events');
});

test('deleting an event keeps its matches', () => {
  const d = E.deleteEvent(deck(), 'e1');
  assert.deepEqual([d.events.length, d.activeEventId, d.matches.length, d.matches[0].eventId], [0, null, 3, undefined]);
});

test('linking an event to another deck takes its rounds along and nothing else', () => {
  const [a, b] = E.moveEvent([deck(), { id: 'b' }], 'e1', 'b', 50);
  assert.deepEqual([a.matches.map(x => x.id), a.events, a.activeEventId], [['m3'], [], null]);
  assert.deepEqual([b.matches.map(x => x.id), b.matches[0].buildId, E.runningEvent(b).name], [['m1', 'm2'], null, 'Nexus']);
  const same = [deck()];
  assert.equal(E.moveEvent(same, 'e1', 'gone', 1), same);
});

test('teammates see finished events, without the deck or notes', async () => {
  const C = await load('/src/sync/cloud.js');
  const deck = { id: 'd', name: 'Secret brew', legendId: 'jinx', main: { x: 3 }, activeEventId: 'now', events: [{ id: 'old', name: 'Nexus Night', ts: 5 }, { id: 'now', name: 'Live', ts: 9 }],
    matches: [{ id: 'm', eventId: 'old', oppLegendId: 'ahri', result: 'W', games: 'WLW', note: 'slow player' }, { id: 'n', eventId: 'now', oppLegendId: 'ahri', result: 'L' }] };
  const copy = C.sharedCopy({ games: { riftbound: { decks: [deck] } } });
  assert.doesNotMatch(JSON.stringify(copy), /Secret brew|slow player|Live/);
  const { results } = C.cleanShared(copy).games.riftbound;
  assert.deepEqual(results, [{ id: 'old', name: 'Nexus Night', ts: 5, legendId: 'jinx', rounds: [{ opp: 'ahri', result: 'W', games: 'WLW' }] }]);
  const E2 = await load('/src/utils/events.js');
  assert.deepEqual(E2.teamResults([{ id: 'p', results }]).map(({ w, l, d }) => [w, l, d]), [[1, 0, 0]]);
  assert.deepEqual(E2.cleanResults([{ id: 'x', ts: 1, rounds: [{ result: 'Z' }] }, null, { id: 'y' }]), []);
});
