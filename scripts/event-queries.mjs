// The codes PlayRiftbound knows its event queries by (see src/utils/playRiftbound.js).
// They change when Riot updates the site, so each data build checks the last ones
// still work and looks them up again if not. The lookup follows the one in the
// team's Discord bot: the list is in a script that only another script mentions.
import { readFile } from 'node:fs/promises';
import { findTeamEvents, ask, TEAM } from '../src/utils/playRiftbound.js';

const SAVED = new URL('./web-data/event-queries.json', import.meta.url);
const LIVE = 'https://nappey.github.io/riftbound-collection-manager/deckbuilder/data/event-queries.json';
const ASSETS = 'https://events.playriftbound.com';
const LIST = 'apollo-persisted-query-manifest';
const text = async (url) => { const res = await fetch(url); if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`); return res.text(); };

/** The two codes, from the script holding the whole list. */
export function readCodes(src) {
  const code = (name) => {
    for (const [, body] of src.matchAll(/\{([^{}]{0,400}?)(?:,\\?"type|,\\?"body|\})/g)) {
      if (body.includes(`"name":"${name}"`) || body.includes(`"name\\":\\"${name}\\"`)) { const id = body.match(/[0-9a-f]{64}/)?.[0]; if (id) return id; }
    }
    return null;
  };
  const search = code('CompeteTournamentSearch'), event = code('GetCompeteTournamentForRiftboundPlayer');
  return src.includes(LIST) && search && event ? { search, event } : null;
}

async function lookUp() {
  const page = await text('https://playriftbound.com/en-US/events');
  const files = [...new Set(page.match(/\/_next\/static\/chunks\/[\w./-]+\.js/g) ?? [])];
  const seen = [];
  let id;
  for (let i = 0; i < files.length; i += 4) {
    for (const src of await Promise.all(files.slice(i, i + 4).map((f) => text(ASSETS + f)))) {
      const direct = readCodes(src);
      if (direct) return direct;
      seen.push(src);
      id ??= src.match(/loadManifest:\(\)=>\w+\.A\((\d+)\)/)?.[1];
    }
    const file = id && seen.map((s) => s.match(new RegExp(`\\b${id},\\w+=>\\{[^}]{0,300}?"(static/chunks/[\\w.-]+\\.js)"`))?.[1]).find(Boolean);
    if (file) { const codes = readCodes(await text(`${ASSETS}/_next/${file}`)); if (codes) return codes; }
  }
  throw new Error(`no query list in ${files.length} scripts`);
}

async function works(codes) {
  try {
    const found = await ask('CompeteTournamentSearch', codes.search, { sport: 'rb', first: 1, sortBy: { rb: 'DATE' }, filter: { rb: { coords: TEAM.near, distanceMeters: TEAM.distanceMeters } } });
    const id = found.competeTournamentSearch.edges[0]?.node.tournament.id;
    if (id) await ask('GetCompeteTournamentForRiftboundPlayer', codes.event, { tournamentId: id });
    return true;
  } catch (e) {
    if (e.stale) return false;
    throw e;
  }
}

/** Codes that work today. Never fails the build: the events page just shows an older list, or none. */
export async function eventQueries() {
  const saved = JSON.parse(await readFile(SAVED, 'utf8'));
  let last = saved;
  try {
    for (const read of [() => text(LIVE).then(JSON.parse), () => saved]) {
      const codes = await Promise.resolve().then(read).catch(() => null);
      if (!codes?.search || !codes.event) continue;
      last = codes;
      if (await works(codes)) return codes;
    }
    const codes = await lookUp();
    if (!await works(codes)) throw new Error('the codes just looked up were refused');
    console.log('Event queries changed; looked them up again');
    return codes;
  } catch (e) {
    console.log(`::warning::Couldn't check the event queries: ${e?.message ?? e}`);
    return last;
  }
}

// node scripts/event-queries.mjs [--lookup]  → try it: this week's team events
if (process.argv[1]?.endsWith('event-queries.mjs')) {
  const codes = process.argv.includes('--lookup') ? await lookUp() : await eventQueries();
  console.log(codes);
  for (const e of await findTeamEvents(codes)) console.log(e.startsAt, e.name, '|', e.venue, `| ${e.registered}/${e.capacity} |`, e.players.join(', '));
}
