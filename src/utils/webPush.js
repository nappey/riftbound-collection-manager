// Sends one push notification: RFC 8291 (its encryption) and RFC 8292 (who it's
// from), with the Web Crypto that Cloudflare's servers and Node both have.
// Runs on the site's server (functions/alerts.js).

const enc = new TextEncoder();
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
export const toBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromBase64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', namedCurve: 'P-256' };

/** A new signing key → { public, jwk }. */
export async function newSigningKey() {
  const pair = await crypto.subtle.generateKey(SIGN, true, ['sign', 'verify']);
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { public: toBase64(await crypto.subtle.exportKey('raw', pair.publicKey)), jwk: { kty, crv, x, y, d } };
}

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** text, readable only by the device. salt and pair are random except in tests. */
export async function encrypt(text, { p256dh, auth }, { salt = crypto.getRandomValues(new Uint8Array(16)), pair } = {}) {
  const ours = pair ?? await crypto.subtle.generateKey(CURVE, true, ['deriveBits']);
  const theirs = fromBase64(p256dh);
  const from = new Uint8Array(await crypto.subtle.exportKey('raw', ours.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, CURVE, false, []) }, ours.privateKey, 256));
  const secret = await hkdf(fromBase64(auth), shared, join(enc.encode('WebPush: info\0'), theirs, from), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, secret, enc.encode('Content-Encoding: nonce\0'), 12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, from.length]), from, sealed);
}

/** The Authorization header for one push service. contact: a page about who's sending. */
export async function signFor(origin, signing, contact, now) {
  const part = (v) => toBase64(enc.encode(JSON.stringify(v)));
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })}`;
  const key = await crypto.subtle.importKey('jwk', signing.jwk, SIGN, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(body));
  return `vapid t=${body}.${toBase64(signature)}, k=${signing.public}`;
}

/** → 'sent', 'gone' (that device will never get another), or 'failed'. ttl: seconds it's still worth delivering. */
export async function sendPush(device, message, authorization, { ttl = 1800, fetcher = fetch } = {}) {
  const res = await fetcher(device.endpoint, {
    method: 'POST', body: await encrypt(JSON.stringify(message), device),
    headers: { authorization, ttl: String(ttl), urgency: 'high', 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream' },
  });
  return res.ok ? 'sent' : res.status === 404 || res.status === 410 ? 'gone' : 'failed';
}
