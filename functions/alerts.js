// Cloudflare Pages function for /alerts: sends push notifications about events
// people follow, so they arrive with the site closed. The database calls it
// once a minute while a followed event is on (alerts_tick() in
// supabase/schema.sql), with a key only the two of them know; the database
// checks that key itself, so anyone else calling this gets nothing.
import { SUPABASE_KEY, SUPABASE_URL } from '../src/sync/supabaseProject.js';
import { findEvent } from '../src/utils/playRiftbound.js';
import { cleanTeamEvents } from '../src/utils/teamEvents.js';
import { newsOf, seenOf } from '../src/utils/followEvents.js';
import { newSigningKey, sendPush, signFor } from '../src/utils/webPush.js';

const MAX_SENDS = 35; // the server may make 50 requests a time
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function onRequestPost({ request, env }) {
  const job_key = request.headers.get('x-alerts-key') ?? '';
  if (!/^[0-9a-f]{64}$/.test(job_key)) return reply(403, { error: 'not_allowed' });
  const db = async (name, body) => {
    const key = env.SUPABASE_KEY ?? SUPABASE_KEY;
    const res = await fetch(`${env.SUPABASE_URL ?? SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify({ job_key, ...body }),
    });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return res.status === 204 ? null : res.json();
  };
  let due;
  try { due = await db('alerts_due'); } catch (e) { console.error(e); return reply(403, { error: 'not_allowed' }); }

  const now = Date.now(), site = new URL(request.url).origin;
  const signing = due.key ?? await db('alerts_save_key', { signing_key: await newSigningKey() });
  const queries = due.events.length ? await (await env.ASSETS.fetch(new URL('/data/event-queries.json', request.url))).json() : null;
  const signed = new Map(), gone = [];
  const count = { sent: 0, gone: 0, failed: 0 };
  for (const { id, seen, people } of due.events) {
    try {
      const event = await findEvent(id, queries, { now });
      if (!event) continue;
      const next = seenOf(cleanTeamEvents({ events: [event] })[0].play);
      if (seen && JSON.stringify(ordered(seen)) === JSON.stringify(ordered(next))) continue;
      if (!await db('alerts_claim', { event: id, was: seen, next })) continue;
      for (const person of people) {
        const mine = cleanTeamEvents({ events: [event] }, person.name)[0]; // theirs says "You"
        const news = newsOf(mine, seen);
        if (!news) continue;
        const message = { title: `${news.title} · ${mine.name}`, body: news.lines.slice(0, 6).join('\n'), tag: id };
        await Promise.all(person.devices.slice(0, Math.max(0, MAX_SENDS - count.sent - count.failed - count.gone)).map(async (device) => {
          const { origin } = new URL(device.endpoint);
          if (!signed.has(origin)) signed.set(origin, signFor(origin, signing, site, now));
          const went = await sendPush(device, message, await signed.get(origin)).catch(() => 'failed');
          count[went] += 1;
          if (went === 'gone') gone.push(device.endpoint);
        }));
      }
    } catch (e) { console.error(e); } // the other events still get theirs
  }
  if (gone.length) await db('alerts_gone', { endpoints: gone }).catch((e) => console.error(e));
  return reply(200, count);
}

// The database keeps the same fields in an order of its own.
const ordered = ({ round = null, over = false, results = [] }) => [round, over, results];
