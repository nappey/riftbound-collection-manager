import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helper.mjs';

const T = await load('/src/utils/teamEvents.js');
const P = await load('/src/utils/playRiftbound.js');
const E = await load('/src/utils/events.js');
const at = (d, h) => new Date(2027, 0, d, h).toISOString();

test('events are cleaned and sorted, with you first', () => {
  const list = T.cleanTeamEvents({ events: [
    { id: '2', name: 'Later', startsAt: at(3, 18), url: 'javascript:alert(1)', players: ['Melo'] },
    { id: '1', name: 'Nexus Night', startsAt: at(2, 18), url: 'https://playriftbound.com/en-US/events/1', registered: 24, capacity: 32, players: ['Appy', 'Heebs', 7] },
    { id: '3', name: 'No date', startsAt: 'soon' }, null,
  ] }, 'FF heebs');
  assert.deepEqual(list.map((e) => [e.id, e.url, e.you, e.capacity]), [['1', 'https://playriftbound.com/en-US/events/1', true, 32], ['2', null, false, null]]);
  assert.deepEqual(list[0].players, [{ name: 'Heebs', you: true }, { name: 'Appy', you: false }]);
  assert.deepEqual(T.cleanTeamEvents(null), []);
  assert.deepEqual(T.cleanTeamEvents({ events: 'no' }), []);
});

test('teammates are the FF tag, or listed by name', () => {
  const team = { tag: 'FF', alsoPlayers: ['Battle Tested'] };
  assert.deepEqual(['FF Heebs', 'ff  melo', 'battle tested', 'FFion', 'Other', null].map((n) => P.teammateName(n, team)), ['Heebs', 'melo', 'battle tested', null, null, null]);
});

// A stand-in PlayRiftbound: two events, one with a teammate.
const event = (id, hours, count) => ({ node: { organizer: { name: 'Good Games' }, tournament: {
  id, name: `Night ${id}`, startsAt: new Date(NOW + hours * 3600e3).toISOString(), registrantCounts: count ? [{ status: 'REGISTERED', count }] : [],
  config: { participantCapacity: 16, tournamentType: id.startsWith('nexus') ? 'NEXUS_NIGHT' : 'SUMMONER_SKIRMISH' }, tournamentLocation: { city: 'Carmel', adminArea1: 'IN' } } } });
const NOW = Date.parse('2027-01-02T12:00:00Z');
const SIGNED = { a: [['FF Melo', 'REGISTERED'], ['Someone', 'REGISTERED'], ['FF Gone', 'CANCELLED']], b: [['Nobody', 'REGISTERED']] };
const answer = (body, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body });
const fetcher = async (url) => {
  const q = new URL(url).searchParams, v = JSON.parse(q.get('variables'));
  if (q.get('operationName') === 'CompeteTournamentSearch') return answer({ data: { competeTournamentSearch: { edges: [event('b', 1, 1), event('a', 5, 2), event('empty', 6, 0), event('far', 200, 9)], pageInfo: { hasNextPage: false } } } });
  return answer({ data: { competeTournaments: [{ tournamentRegistrants: SIGNED[v.tournamentId].map(([displayName, status]) => ({ status, player: { displayName } })) }] } });
};

test('only events with a teammate still signed up are found', async () => {
  const list = await P.findTeamEvents({ search: 's', event: 'e' }, { now: NOW, fetcher });
  assert.deepEqual(list, [{ id: 'a', name: 'Night a', startsAt: '2027-01-02T17:00:00.000Z', url: 'https://playriftbound.com/en-US/events/a',
    venue: 'Good Games · Carmel, IN', registered: 2, capacity: 16, nexus: false, players: ['Melo'] }]);
});

test('every Nexus Night is listed, even with nobody signed up', async () => {
  const nights = async (url) => (new URL(url).searchParams.get('operationName') === 'CompeteTournamentSearch'
    ? answer({ data: { competeTournamentSearch: { edges: [event('nexus1', 1, 0), event('nexus2', 2, 1), event('b', 3, 1)], pageInfo: {} } } })
    : answer({ data: { competeTournaments: [{ tournamentRegistrants: [{ status: 'REGISTERED', player: { displayName: 'Nobody' } }] }] } }));
  const list = await P.findTeamEvents({ search: 's', event: 'e' }, { now: NOW, fetcher: nights });
  assert.deepEqual(list.map((e) => [e.id, e.nexus, e.players.length, e.registered]), [['nexus1', true, 0, 0], ['nexus2', true, 0, 1]]);
});

test('an outdated query code is recognised', async () => {
  const old = async () => answer({ errors: [{ message: 'no', extensions: { code: 'PERSISTED_QUERY_NOT_IN_LIST' } }] }, false);
  await assert.rejects(P.ask('X', 'h', {}, old), (e) => e.stale && e.status === 400);
});

test('an event stays listed for a while after it starts', () => {
  const e = (id, h) => ({ id, startsAt: new Date(NOW + h * 3600e3).toISOString() });
  assert.deepEqual(P.keepStarted([e('next', 3)], [e('on', -2), e('over', -9), e('dropped', 2)], NOW).map((x) => x.id), ['on', 'next']);
});

test('events are grouped by day, and can be started on the day', () => {
  const now = new Date(2027, 0, 2, 9).getTime();
  const list = T.cleanTeamEvents({ events: [2, 2, 3, 5].map((d, i) => ({ id: String(i), startsAt: at(d, 18 + (i % 2)), players: [] })) });
  const days = T.eventDays(list, now);
  assert.deepEqual(days.map((d) => d.events.length), [2, 1, 1]);
  assert.match(days[0].label, /^Today · /);
  assert.match(days[1].label, /^Tomorrow · /);
  assert.deepEqual(list.map((e) => T.canStart(e, now)), [true, true, false, false]);
});

test('an event started from the team list remembers which one it is', () => {
  const d = E.startEvent({ id: 'a' }, { id: 'e', name: 'N', ts: 1, teamId: '117' });
  assert.equal(E.listEvents([E.endEvent(d, 2)])[0].event.teamId, '117');
});

test('an event link gives its id, and other links do not', () => {
  const id = '117101682297573140';
  for (const l of [`https://playriftbound.com/en-US/events/${id}`, ` playriftbound.com/de-de/events/${id}/?x=1 `, `https://www.playriftbound.com/events/${id}`]) assert.equal(P.eventIdFrom(l), id);
  for (const l of ['', id, 'https://playriftbound.com/en-US/events', `https://evil.com/events/${id}`, `https://notplayriftbound.com/events/${id}`, null]) assert.equal(P.eventIdFrom(l), null);
});

test('one event is looked up by id, with its teammates', async () => {
  const t = { ...event('a', 5, 2).node.tournament, tournamentRegistrants: [{ status: 'REGISTERED', player: { displayName: 'FF Melo' } }] };
  t.tournamentLocation = { ...t.tournamentLocation, line1: '1 Main St' };
  const one = await P.findEvent('a', { event: 'e' }, { fetcher: async () => answer({ data: { competeTournaments: [t] } }) });
  assert.deepEqual([one.venue, one.players, one.registered], ['1 Main St · Carmel, IN', ['Melo'], 2]);
  assert.equal(await P.findEvent('a', { event: 'e' }, { fetcher: async () => answer({ data: { competeTournaments: [] } }) }), null);
});

test('added events join the list once, with who added them, until they have been played', () => {
  const e = (id, h) => ({ id, startsAt: NOW + h * 3600e3, players: [] });
  const list = T.withAdded([e('a', 1), e('b', 3)], [{ by: null, events: [e('b', 3), e('old', -9)] }, { by: 'Sam', events: [e('b', 3), e('c', 2)] }], NOW);
  assert.deepEqual(list.map((x) => [x.id, x.added, x.addedBy]), [['a', undefined, undefined], ['c', undefined, ['Sam']], ['b', true, ['Sam']]]);
});

test('teammates see the events you added, cleaned', async () => {
  const C = await load('/src/sync/cloud.js');
  const mine = { id: '1234567', name: 'Regional', startsAt: '2027-02-01T12:00:00Z', url: 'https://evil.com', players: ['Melo', 4] };
  const copy = C.sharedCopy({ games: { riftbound: { addedEvents: [mine, { id: 'x' }], oppNotes: { a: 'private' } } } });
  const [got, ...rest] = C.cleanShared(copy).games.riftbound.addedEvents;
  assert.deepEqual([got.id, got.url, got.players, rest.length], ['1234567', 'https://playriftbound.com/en-US/events/1234567', ['Melo'], 0]);
  assert.equal('oppNotes' in copy.games.riftbound, false);
});
