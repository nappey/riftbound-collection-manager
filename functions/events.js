// Cloudflare Pages function for /events: the week's events teammates are signed
// up for (src/utils/playRiftbound.js). Only for signed-in members of the Discord
// server, since it says where people will be: the database checks the caller's
// sign-in. Everyone shares one answer for half an hour.
import { SUPABASE_KEY, SUPABASE_URL } from '../src/sync/supabaseProject.js';
import { findTeamEvents, keepStarted } from '../src/utils/playRiftbound.js';

const FRESH_MS = 30 * 60 * 1000;
let memory = null; // { at, events }, while this copy of the function stays warm

const reply = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
});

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
  const store = globalThis.caches?.default;
  const key = new URL('/events/shared-copy', request.url).href; // never served: only this function reads it
  const kept = await store?.match(key).then((r) => r?.json()).catch(() => null) ?? null;
  const last = (kept?.at ?? 0) > (memory?.at ?? 0) ? kept : memory;
  if (last && now - last.at < FRESH_MS) return reply(200, last);
  try {
    const queries = await (await env.ASSETS.fetch(new URL('/data/event-queries.json', request.url))).json();
    memory = { at: now, events: keepStarted(await findTeamEvents(queries, { now }), last?.events, now) };
    const copy = new Response(JSON.stringify(memory), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=86400' } });
    if (store) waitUntil(store.put(key, copy).catch(() => { /* asked again next time */ }));
    return reply(200, memory);
  } catch (e) {
    console.error(e);
    return last ? reply(200, last) : reply(502, { error: 'unavailable' }); // an older list beats none
  }
}
