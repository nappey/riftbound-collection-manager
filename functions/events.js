// Cloudflare Pages function for /events: the week's events teammates are signed
// up for (src/utils/playRiftbound.js). Only for signed-in members of the Discord
// server, since it says where people will be: the database checks the caller's
// sign-in. Everyone shares one answer for half an hour.
// With { ids: [...] } it looks up just those events instead, for ones added by link.
import { SUPABASE_KEY, SUPABASE_URL } from '../src/sync/supabaseProject.js';
import { findEvent, findTeamEvents, keepStarted } from '../src/utils/playRiftbound.js';

const FRESH_MS = 30 * 60 * 1000;
let memory = null; // { at, events }, while this copy of the function stays warm
const single = new Map(); // event id → { at, event }, the same way
const MAX_IDS = 30, AT_ONCE = 3;

const reply = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
});

const readQueries = async (request, env) => (await env.ASSETS.fetch(new URL('/data/event-queries.json', request.url))).json();

async function lookUp(ids, request, env, now) {
  const queries = await readQueries(request, env);
  if (single.size > 200) single.clear();
  const events = [];
  for (let i = 0; i < ids.length; i += AT_ONCE) {
    events.push(...await Promise.all(ids.slice(i, i + AT_ONCE).map(async (id) => {
      const had = single.get(id);
      if (had && now - had.at < FRESH_MS) return had.event;
      const event = await findEvent(id, queries);
      if (event) single.set(id, { at: now, event });
      return event;
    })));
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
  if (asked?.ids !== undefined) {
    const ids = Array.isArray(asked.ids) ? [...new Set(asked.ids)] : [];
    if (!ids.length || ids.length > MAX_IDS || !ids.every((id) => typeof id === 'string' && /^\d{6,25}$/.test(id))) return reply(400, { error: 'bad_ids' });
    try { return reply(200, { events: await lookUp(ids, request, env, now) }); } catch (e) {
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
    if (store) waitUntil(store.put(key, copy).catch(() => { /* asked again next time */ }));
    return reply(200, memory);
  } catch (e) {
    console.error(e);
    return last ? reply(200, last) : reply(502, { error: 'unavailable' }); // an older list beats none
  }
}
