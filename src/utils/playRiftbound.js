// Finds the week's events that teammates are signed up for, from PlayRiftbound's
// own event search. Runs on the site's server (functions/events.js): browsers on
// other sites aren't allowed to ask it directly.
//
// It only answers queries it already knows, named by a code ("hash") that changes
// when Riot updates the site. scripts/event-queries.mjs looks the codes up on
// every deploy (daily at least) → data/event-queries.json: { search, event }.

/** Who counts as a teammate, and where to look. */
export const TEAM = {
  tag: 'FF',        // players whose name starts with "FF "
  alsoPlayers: [],  // teammates who play without the tag, by PlayRiftbound name
  near: { latitude: 39.7684, longitude: -86.1581 }, // Indianapolis
  distanceMeters: 161000, // about 100 miles, the most the search allows
  days: 7,
};
/** An event drops out of the search once it starts; keep listing it this long. */
export const KEEP_MS = 8 * 3600 * 1000;

const API = 'https://playriftbound.com/api/gql';
const MAX_EVENTS = 40; // sign-up lists read per look; the server may make 50 requests
const AT_ONCE = 3;

const plain = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const gone = (status) => /CANCEL|WITHDRAW|REMOV|DECLIN|REJECT/i.test(status ?? '');
const registered = (t) => t.registrantCounts?.find((c) => c.status === 'REGISTERED')?.count ?? 0;

/** "FF Heebs" → "Heebs" for a teammate, null for anyone else. */
export function teammateName(name, team = TEAM) {
  const clean = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (plain(clean).startsWith(`${plain(team.tag)} `)) return clean.slice(team.tag.length + 1);
  return team.alsoPlayers.some((p) => plain(p) === plain(clean)) ? clean : null;
}

/** One query. Throws an Error with .status and .stale (the code has changed). */
export async function ask(operationName, hash, variables, fetcher = fetch) {
  const params = new URLSearchParams({
    operationName, variables: JSON.stringify(variables),
    extensions: JSON.stringify({ persistedQuery: { version: 1, sha256Hash: hash } }),
  });
  const res = await fetcher(`${API}?${params}`, {
    headers: { 'apollo-require-preflight': 'true', 'apollographql-client-name': 'team-events', 'apollographql-client-version': '1.0.0' },
  });
  const body = await res.json().catch(() => null);
  if (res.ok && body?.data && !body.errors?.length) return body.data;
  const err = new Error(`${operationName}: HTTP ${res.status} ${body?.errors?.[0]?.message ?? ''}`.trim());
  err.status = res.status;
  err.stale = !!body?.errors?.some((e) => e.extensions?.code === 'PERSISTED_QUERY_NOT_IN_LIST');
  throw err;
}

export async function searchEvents(hash, { now, team = TEAM, fetcher } = {}) {
  const until = now + team.days * 86400e3, out = [];
  let after;
  for (let page = 0; page < 3; page++) {
    const { competeTournamentSearch: found } = await ask('CompeteTournamentSearch', hash, {
      sport: 'rb', first: 100, sortBy: { rb: 'DATE' },
      filter: { rb: { coords: team.near, distanceMeters: team.distanceMeters } }, ...(after ? { after } : {}),
    }, fetcher);
    const nodes = found.edges.map((e) => e.node).filter((n) => n?.tournament?.startsAt);
    out.push(...nodes);
    after = found.pageInfo.endCursor;
    if (!found.pageInfo.hasNextPage || !after || Date.parse(nodes.at(-1)?.tournament.startsAt) > until) break;
  }
  return out.filter((n) => Date.parse(n.tournament.startsAt) <= until);
}

/**
 * Events with a teammate signed up, plus every Nexus Night (nexus: true), soonest first
 * → [{ id, name, url, startsAt, venue, registered, capacity, nexus, players: [name] }]
 */
export async function findTeamEvents(queries, { now = Date.now(), team = TEAM, fetcher } = {}) {
  const isNexus = (n) => n.tournament.config?.tournamentType === 'NEXUS_NIGHT';
  const found = (await searchEvents(queries.search, { now, team, fetcher })).filter((n) => registered(n.tournament) > 0 || isNexus(n));
  const read = new Set(found.filter((n) => registered(n.tournament) > 0).slice(0, MAX_EVENTS));
  const out = [];
  for (let i = 0; i < found.length; i += AT_ONCE) {
    out.push(...await Promise.all(found.slice(i, i + AT_ONCE).map(async (n) => {
      const { tournament: t, organizer } = n;
      const data = read.has(n) && await ask('GetCompeteTournamentForRiftboundPlayer', queries.event, { tournamentId: t.id }, fetcher);
      const names = (data?.competeTournaments?.[0]?.tournamentRegistrants ?? [])
        .filter((r) => !gone(r.status)).map((r) => teammateName(r.player?.displayName, team)).filter(Boolean);
      const place = [t.tournamentLocation?.city, t.tournamentLocation?.adminArea1].filter(Boolean).join(', ');
      return {
        id: t.id, name: t.name, startsAt: t.startsAt, url: `https://playriftbound.com/en-US/events/${t.id}`,
        venue: [organizer?.name, place].filter(Boolean).join(' · '),
        registered: registered(t), capacity: t.config?.participantCapacity ?? null, nexus: isNexus(n),
        players: [...new Set(names)].sort((a, b) => a.localeCompare(b)),
      };
    })));
  }
  return out.filter((e) => e.players.length || e.nexus).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

/** Add back events from an earlier look that have started since, so today's don't vanish mid-event. */
export function keepStarted(fresh, before, now) {
  const have = new Set(fresh.map((e) => e.id));
  const started = (before ?? []).filter((e) => { const t = new Date(e.startsAt).getTime(); return !have.has(e.id) && t <= now && now - t < KEEP_MS; });
  return [...started, ...fresh].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
}
