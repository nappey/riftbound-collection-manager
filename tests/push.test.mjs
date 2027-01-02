import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { load } from './helper.mjs';

const W = await load('/src/utils/webPush.js');
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
const device = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };

test('encryption matches the example in RFC 8291', async () => {
  const pub = W.fromBase64('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const jwk = { kty: 'EC', crv: 'P-256', x: W.toBase64(pub.slice(1, 33)), y: W.toBase64(pub.slice(33)), d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' };
  const pair = { privateKey: await crypto.subtle.importKey('jwk', jwk, CURVE, false, ['deriveBits']), publicKey: await crypto.subtle.importKey('raw', pub, CURVE, true, []) };
  const sealed = await W.encrypt('When I grow up, I want to be a watermelon', device, { salt: W.fromBase64('DGv6ra1nlYgDCS1FRnbzlw'), pair });
  assert.equal(W.toBase64(sealed), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('messages are signed for the push service, and dead devices are noticed', async () => {
  const signing = await W.newSigningKey(), now = Date.parse('2027-01-02T20:00:00Z');
  const header = await W.signFor('https://fcm.googleapis.com', signing, 'https://site.example', now);
  const [, token, k] = header.match(/^vapid t=(.+), k=(.+)$/), [head, claims, signature] = token.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')), { aud: 'https://fcm.googleapis.com', exp: now / 1000 + 43200, sub: 'https://site.example' });
  const key = await crypto.subtle.importKey('raw', W.fromBase64(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, W.fromBase64(signature), new TextEncoder().encode(`${head}.${claims}`)));
  const answer = (status) => W.sendPush(device, { title: 'x' }, header, { fetcher: async () => new Response(null, { status }) });
  assert.deepEqual(await Promise.all([201, 410, 404, 500].map(answer)), ['sent', 'gone', 'gone', 'failed']);
});

// The service worker itself, with a stand-in browser around it.
async function worker(userAgent, windows) {
  const on = {}, did = [];
  const self = {
    navigator: { userAgent }, addEventListener: (type, fn) => { on[type] = fn; },
    registration: { scope: 'https://site.example/', showNotification: async (title, o) => did.push(['show', title, o.body, o.tag]) },
    clients: { matchAll: async () => windows, openWindow: async (url) => did.push(['open', url]) },
  };
  vm.runInNewContext(await readFile(new URL('../src/web/sw.template.js', import.meta.url), 'utf8'), { self, URL });
  const fire = async (type, event) => { let wait; on[type]({ ...event, waitUntil: (p) => { wait = p; } }); await wait; return did.splice(0); };
  return {
    push: () => fire('push', { data: { json: () => ({ title: 'Round 2 is up', body: 'You vs Kim', tag: '1' }) } }),
    tap: () => fire('notificationclick', { notification: { close: () => did.push(['close']) } }),
  };
}
const CHROME = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36';
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const window = (visibilityState, did = []) => ({ visibilityState, postMessage: (m) => did.push(m.go), focus: async () => did.push('focus'), did });

test('an alert shows with the site closed, and tapping it opens the events page', async () => {
  const shown = ['show', 'Round 2 is up', 'You vs Kim', '1'];
  const closed = await worker(CHROME, []);
  assert.deepEqual(await closed.push(), [shown]);
  assert.deepEqual(await closed.tap(), [['close'], ['open', 'https://site.example/?go=tournaments']]);
  const behind = window('hidden'), hidden = await worker(CHROME, [behind]);
  assert.deepEqual(await hidden.push(), [shown]);
  await hidden.tap();
  assert.deepEqual(behind.did, ['tournaments', 'focus']);
  assert.deepEqual(await (await worker(CHROME, [window('visible')])).push(), []); // the page shows a toast
  assert.deepEqual(await (await worker(SAFARI, [window('visible')])).push(), [shown]);
});
