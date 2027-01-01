// Share a deck or build as a link: the list is deflated and base64url-encoded
// into the URL, so nothing is stored anywhere. Decks open on the team website
// (/deck?d=…, no sign-in; a query, because Discord never sees what's after a #
// and couldn't make a preview). Whole build trees (#tree=…), and deck links made
// before that (#deck=…), open in the standalone deck builder. The app's Import
// box accepts them all. Used by functions/deck.js too, so no browser-only code.

const SITE = 'https://riftbound-card-manager.pages.dev/';
const BUILDER = 'https://nappey.github.io/riftbound-collection-manager/deckbuilder/';
const VERSION = 1;

const nonZero = (m) => Object.fromEntries(Object.entries(m || {}).filter(([, q]) => q > 0));

function toB64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64Url(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** A deck-like list → the payload stored in a link. */
export function sharePayload({ gameId, name, identityIds = [], bonusLegendIds = [], list, notes }) {
  return {
    v: VERSION, g: gameId, n: name || 'Shared deck',
    id: identityIds, ...(bonusLegendIds.length ? { bl: bonusLegendIds } : {}),
    ch: list.championId ?? null,
    m: nonZero(list.main), s: nonZero(list.sideboard), b: nonZero(list.bench), r: nonZero(list.runes),
    ...(notes ? { no: String(notes).slice(0, 2000) } : {}),
  };
}

export async function encodeShare(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return toB64Url(await pipe(bytes, new CompressionStream('deflate-raw')));
}

export const deckLink = (code) => `${SITE}deck?d=${code}`;
/** The same deck in the standalone deck builder, for people without an account. */
export const builderUrl = (code) => `${BUILDER}#deck=${code}`;

export async function shareUrl(payload) {
  return deckLink(await encodeShare(payload));
}

/** A link to a whole build tree (see treeShare.js). */
export async function treeUrl(payload) {
  return `${BUILDER}#tree=${await encodeShare(payload)}`;
}

/** The encoded part of any share link (or a bare #deck= / #tree= hash), else null. */
export function findShareCode(text) {
  const m = /(?:#(?:deck|tree)=|\/deck\/?\?(?:[^#\s]*&)?d=)([A-Za-z0-9_-]+)/.exec(String(text ?? ''));
  return m ? m[1] : null;
}

// Real decks are a few hundred bytes and build trees a few thousand; refuse anything far bigger so a crafted
// link can't hang the page (oversized code, or a decompression bomb).
export const MAX_CODE = 32 * 1024;
const MAX_JSON = 256 * 1024;
async function inflateCapped(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_JSON) { reader.cancel(); throw new Error('share too large'); }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Decode a link's payload; null if it isn't a valid share. */
export async function decodeShare(code) {
  try {
    if (typeof code !== 'string' || code.length > MAX_CODE) return null;
    const json = new TextDecoder().decode(await inflateCapped(fromB64Url(code)));
    const p = JSON.parse(json);
    if (p?.kind === 'build-tree') return Array.isArray(p.nodes) ? p : null; // readTree checks the rest
    if (p?.v !== VERSION || typeof p.m !== 'object') return null;
    return p;
  } catch {
    return null;
  }
}

const MAX_ZONE_CARDS = 200;
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * A decoded #deck= payload made safe to show and save: anyone can write a link,
 * so only cards this app knows, sensible counts and plain text get through.
 */
export function readShare(p, { hasCard, isFaction }) {
  const counts = (m, ok, max) => Object.fromEntries(Object.entries(m && typeof m === 'object' ? m : {})
    .filter(([id, q]) => ok(id) && Number.isInteger(q) && q > 0).slice(0, MAX_ZONE_CARDS).map(([id, q]) => [id, Math.min(q, max)]));
  const ids = (a) => (Array.isArray(a) ? a.filter((id) => typeof id === 'string' && hasCard(id)).slice(0, 4) : []);
  const main = counts(p.m, hasCard, 12);
  return {
    v: VERSION, g: p.g, n: text(p.n, 120) || 'Shared deck', id: ids(p.id), bl: ids(p.bl),
    ch: typeof p.ch === 'string' && main[p.ch] ? p.ch : null,
    m: main, s: counts(p.s, hasCard, 12), b: counts(p.b, hasCard, 12), r: counts(p.r, isFaction, 60),
    no: text(p.no, 2000),
  };
}
