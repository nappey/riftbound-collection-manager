// Cloudflare Pages function for /events: the week's events teammates are signed
// up for (src/utils/playRiftbound.js). Only for signed-in members of the Discord
// server, since it says where people will be: the database checks the caller's
// sign-in. Everyone shares one answer for half an hour.
// With { ids: [...] } it looks up just those events instead, for ones added by link.
// With { started: [...] } it gives the team's events that have started, with every
// round: those ids and the ones in the team_events table (supabase/schema.sql).
// PlayRiftbound's search drops an event once it starts, so the table remembers
// each one as it's found, and keeps its results once it's over. It's read and
// written as the caller, under the table's own rules, and everything here still
// works without it, just without older events.
import { SUPABASE_KEY, SUPABASE_URL } from '../src/sync/supabaseProject.js';
import { findEvent, findTeamEvents, KEEP_MS, keepStarted } from '../src/utils/playRiftbound.js';

const FRESH_MS = 30 * 60 * 1000;
let memory = null; // { at, events }, while this copy of the function stays warm
const single = new Map(); // event id → { at, event }, the same way
const MAX_IDS = 30, AT_ONCE = 3;
const LIVE_MS = 45 * 1000; // rounds are looked at again this often
const SHOW_MS = 21 * 86400 * 1000, MAX_ROWS = 25, MAX_LOOKS = 20;

const reply = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
});

const readQueries = async (request, env) => (await env.ASSETS.fetch(new URL('/data/event-queries.json', request.url))).json();

/** One event, from memory if it was just looked at. */
async function look(id, queries, now) {
  const had = single.get(id);
  const fresh = !had ? 0 : had.event.closed || Date.parse(had.event.startsAt) > now ? FRESH_MS : LIVE_MS;
  if (had && now - had.at < fresh) return had.event;
  const event = await findEvent(id, queries, { now });
  if (event) single.set(id, { at: now, event });
  return event;
}

async function table(request, env, query, init = {}) {
  const res = await fetch(`${env.SUPABASE_URL ?? SUPABASE_URL}/rest/v1/team_events${query}`, {
    ...init, headers: { apikey: env.SUPABASE_KEY ?? SUPABASE_KEY, authorization: request.headers.get('authorization'), 'content-type': 'application/json', ...init.headers },
  });
  if (!res.ok) throw new Error(`team_events: HTTP ${res.status}`);
  return init.method ? null : res.json();
}
/** Remember events teammates are in. `replace`: also update ones already there. */
function remember(events, request, env, replace = false) {
  const rows = events.filter((e) => e.players.length || e.play?.players.length).map((e) => ({ id: e.id, starts_at: e.startsAt, done: !!e.closed, data: e }));
  if (!rows.length) return Promise.resolve();
  return table(request, env, '?on_conflict=id', {
    method: 'POST', body: JSON.stringify(rows), headers: { prefer: `resolution=${replace ? 'merge' : 'ignore'}-duplicates,return=minimal` },
  }).catch((e) => console.error(e)); // not set up yet, or someone else just saved it
}

async function startedEvents(ids, request, env, waitUntil, now) {
  const iso = (t) => encodeURIComponent(new Date(t).toISOString());
  const rows = await table(request, env, `?select=id,starts_at,done,data&starts_at=lte.${iso(now)}&starts_at=gte.${iso(now - SHOW_MS)}&order=starts_at.desc&limit=${MAX_ROWS}`)
    .catch((e) => { console.error(e); return []; });
  const have = new Set(rows.map((r) => r.id));
  const all = [...rows, ...ids.filter((id) => !have.has(id)).map((id) => ({ id, done: false, data: null }))];
  const open = all.filter((r) => !r.done).slice(0, MAX_LOOKS);
  const seen = new Map(), closed = [];
  if (open.length) {
    const queries = await readQueries(request, env);
    for (let i = 0; i < open.length; i += AT_ONCE) {
      await Promise.all(open.slice(i, i + AT_ONCE).map(async (r) => {
        const found = await look(r.id, queries, now).catch((e) => { console.error(e); return null; }); // the last copy will do
        if (!found) return;
        const event = { ...found, venue: r.data?.venue || found.venue }; // the search knew the store's name
        seen.set(r.id, event);
        if (event.closed) closed.push(event);
      }));
    }
  }
  if (closed.length) waitUntil(remember(closed, request, env, true));
  return all.map((r) => seen.get(r.id) ?? r.data).filter((e) => e?.play?.players?.length || (e && Date.parse(e.startsAt) > now - KEEP_MS));
}

async function lookUp(ids, request, env, now) {
  const queries = await readQueries(request, env);
  if (single.size > 200) single.clear();
  const events = [];
  for (let i = 0; i < ids.length; i += AT_ONCE) {
    events.push(...await Promise.all(ids.slice(i, i + AT_ONCE).map((id) => look(id, queries, now))));
  }
  return events.filter(Boolean);
}

async function isMember(request, env) {
  const authorization = request.headers.get('authorization');
  if (!/^Bearer \S+$/.test(authorization ?? '')) return false;
  const res = await fetch(`${env.SUPABASE_URL ?? SUPABASE_URL}/rest/v1/rpc/is_member`, {
    method: 'POST', headers: { apikey: env.SUPABASE_KEY ?? SUPABASE_KEY, authorization, 'content-type': 'application/json' }, body: '{}',
  });
  if (res.status >= 500) throw new Error(`member check: HTTP ${res.status}`);
  return res.ok && (await res.json()) === true;
}

// A POST, so the site's service worker (which saves every GET) leaves it alone.
export async function onRequestPost({ request, env, waitUntil }) {
  try {
    if (!await isMember(request, env)) return reply(403, { error: 'members_only' });
  } catch (e) {
    console.error(e);
    return reply(502, { error: 'unavailable' });
  }
  const now = Date.now();
  const asked = await request.json().catch(() => null);
  const list = asked?.ids ?? asked?.started;
  if (list !== undefined) {
    const ids = Array.isArray(list) ? [...new Set(list)] : null;
    if (!ids || (asked.ids && !ids.length) || ids.length > MAX_IDS || !ids.every((id) => typeof id === 'string' && /^\d{6,25}$/.test(id))) return reply(400, { error: 'bad_ids' });
    try {
      if (!asked.ids) return reply(200, { events: await startedEvents(ids, request, env, waitUntil, now) });
      const events = await lookUp(ids, request, env, now);
      waitUntil(remember(events, request, env));
      return reply(200, { events });
    } catch (e) {
      console.error(e);
      return reply(502, { error: 'unavailable' });
    }
  }
  const store = globalThis.caches?.default;
  const key = new URL('/events/shared-copy', request.url).href; // never served: only this function reads it
  const kept = await store?.match(key).then((r) => r?.json()).catch(() => null) ?? null;
  const last = (kept?.at ?? 0) > (memory?.at ?? 0) ? kept : memory;
  if (last && now - last.at < FRESH_MS) return reply(200, last);
  try {
    const queries = await readQueries(request, env);
    memory = { at: now, events: keepStarted(await findTeamEvents(queries, { now }), last?.events, now) };
    const copy = new Response(JSON.stringify(memory), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=86400' } });
    waitUntil(remember(memory.events, request, env));
    if (store) waitUntil(store.put(key, copy).catch(() => { /* asked again next time */ }));
    return reply(200, memory);
  } catch (e) {
    console.error(e);
    return last ? reply(200, last) : reply(502, { error: 'unavailable' }); // an older list beats none
  }
}
