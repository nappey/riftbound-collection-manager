import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, load } from './helper.mjs';

const { applySuggestion, changesText, suggestionRows, withBuildLoaded } = await load('/src/utils/suggestions.js');
const { cleanPost, cleanShared, sharedDecks } = await load('/src/sync/cloud.js');
const { getGame } = await load('/src/games/index.js');

const R = getGame('riftbound').deck;
const cards = [
  card('leg', 'Annie - Dark Child', { type: 'Legend', domain: ['Fury', 'Chaos'] }),
  card('a', 'A'), card('b', 'B'), card('calm', 'Calm one', { domain: ['Calm'] }),
  card('bf1', 'BF 1', { type: 'Battlefield', domain: [] }), card('bf2', 'BF 2', { type: 'Battlefield', domain: [] }),
  card('bf3', 'BF 3', { type: 'Battlefield', domain: [] }), card('bf4', 'BF 4', { type: 'Battlefield', domain: [] }),
];
const cardById = new Map(cards.map((c) => [c.id, c]));
const rules = { R, cardById, identityCards: [cardById.get('leg')] };
const fits = (list, changes) => Object.fromEntries(suggestionRows(list, changes, rules).map((r) => [r.card.id, r.fits]));
const L = (main) => ({ main, sideboard: {}, bench: {}, runes: {}, championId: null });

test('a suggestion only applies as far as the list still allows', () => {
  assert.deepEqual(fits(L({ a: 2, b: 1 }), { main: { a: 2, b: -2 } }), { b: -1, a: 1 });
  assert.deepEqual(fits(L({}), { main: { calm: 1, missing: 1 } }), { calm: 0 }, 'off-domain refused, unknown card dropped');
  assert.equal(suggestionRows(L({}), { main: { a: 1 } }, { ...rules, identityCards: [] }).length, 1, 'a deck with no legend yet is fine');
  const full = L({ bf1: 1, bf2: 1, bf3: 1 });
  assert.deepEqual(fits(full, { main: { bf4: 1 } }), { bf4: 0 });
  assert.deepEqual(fits(full, { main: { bf4: 1, bf1: -1 } }), { bf1: -1, bf4: 1 }, 'cuts make room first');
});

const tree = () => ({
  id: 'd', name: 'Deck', shared: true, notes: 'secret', ...L({ a: 1 }), championId: 'a',
  builds: { activeId: 'b1', nodes: [
    { id: 'c', kind: 'core', name: 'Core', notes: 'secret', parents: [], list: L({ a: 1 }) },
    { id: 'b1', kind: 'build', name: 'One', notes: 'secret', parents: ['c'], list: L({ stale: 3 }) },
    { id: 'b2', kind: 'build', name: 'Two', parents: ['c', 'n'], list: L({ b: 1 }), history: [] },
    { id: 'n', kind: 'note', name: 'N', notes: 'secret', parents: [] },
  ] },
});

test('accepting changes the right build and keeps its old list as a version', () => {
  const d = tree();
  const rows = suggestionRows(d.builds.nodes[2].list, { main: { b: 2 }, sideboard: { a: 1 } }, rules);
  assert.equal(changesText(rows), '+2 B, +1 A (sideboard)');
  const next = applySuggestion(d, 'b2', rows, 'Before');
  const b2 = next.builds.nodes.find((n) => n.id === 'b2');
  assert.deepEqual([b2.list.main, b2.list.sideboard, next.main], [{ b: 3 }, { a: 1 }, { a: 1 }]);
  assert.deepEqual([b2.history.at(-1).label, b2.history.at(-1).list.main], ['Before', { b: 1 }]);
  // The loaded build lives in the deck's own zones; cutting the champion clears it.
  const live = applySuggestion(d, 'b1', suggestionRows(d, { main: { a: -1 } }, rules));
  assert.deepEqual([live.main, live.championId], [{}, null]);
  assert.equal(applySuggestion(d, 'gone', rows), d, 'unknown build: nothing changes');
  assert.deepEqual(applySuggestion({ ...d, builds: null }, null, rows).main, { a: 1, b: 2 });
});

test('builds are shared only when asked, without notes', () => {
  assert.equal(sharedDecks([tree()])[0].builds, undefined);
  const [d] = sharedDecks([{ ...tree(), shareBuilds: true }]);
  assert.deepEqual(d.builds.nodes.map((n) => n.id), ['c', 'b1', 'b2']);
  assert.deepEqual(d.builds.nodes[2].parents, ['c']);
  assert.ok(!('list' in d.builds.nodes[1]) && !JSON.stringify(d).includes('secret'));
  const back = cleanShared({ games: { riftbound: { decks: [d] } } }).games.riftbound.decks[0];
  const loaded = withBuildLoaded(back, 'b2');
  assert.deepEqual([loaded.main, loaded.builds.activeId], [{ b: 1 }, 'b2']);
  assert.deepEqual(loaded.builds.nodes.find((n) => n.id === 'b1').list.main, { a: 1 }, 'the other build keeps its list');
});

test('builds and posts from other people are cleaned', () => {
  const builds = { activeId: 'x', nodes: [null, { id: 5 }, { id: 'ok', kind: 'evil', name: 7, parents: 'no', status: 'hax', list: { main: { a: 'x', b: 2 } } }, { id: 'ok' }] };
  const d = cleanShared({ games: { riftbound: { decks: [{ id: 'd', builds }] } } }).games.riftbound.decks[0];
  assert.deepEqual(d.builds, { activeId: null, nodes: [{ id: 'ok', kind: 'build', name: '', parents: [], status: null, list: { main: { b: 2 }, sideboard: {}, bench: {}, runes: {}, championId: null } }] });
  const p = cleanPost({ id: '1', body: 'x'.repeat(5000), status: 'weird', cards: { main: { a: 99, b: 1.5, c: -2, d: 0 }, other: { a: 1 } } });
  assert.equal(p.body.length, 1000);
  assert.deepEqual([p.cards, p.status, p.at], [{ main: { c: -2 }, sideboard: {} }, 'open', 0]);
});

test('teammates show as their Discord name and picture, never an account id', async () => {
  const { parseFriend } = await load('/src/sync/snapshot.js');
  const { discordPicture } = await load('/src/sync/cloud.js');
  const text = JSON.stringify({ app: 'card-manager', format: 1, savedAt: 1, deviceId: 'd', owner: { name: 'typed' }, games: {} });
  const f = parseFriend({ file: '0b0e-uuid', text, name: 'Alex', avatar: 'pic' });
  assert.deepEqual([f.id, f.name, f.avatar], ['0b0e-uuid', 'Alex', 'pic']);
  assert.equal(parseFriend({ file: 'card-manager-sam.json', text }).name, 'typed', 'sync folders still use the typed name');
  assert.equal(discordPicture('https://cdn.discordapp.com/avatars/1/a_b.png'), 'https://cdn.discordapp.com/avatars/1/a_b.png?size=128');
  for (const bad of [null, 'https://evil.example/a.png', 'https://cdn.discordapp.com.evil.example/a.png', 'javascript:alert(1)']) assert.equal(discordPicture(bad), null);
});
