// Share a deck or build as a link: the list is deflated and base64url-encoded
// into the URL hash (#deck=…), so nothing is uploaded anywhere. The web deck
// builder opens these links; the app's Import box accepts them too.

export const SHARE_BASE = 'https://nappey.github.io/riftbound-collection-manager/deckbuilder/';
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

export async function shareUrl(payload) {
  return `${SHARE_BASE}#deck=${await encodeShare(payload)}`;
}

/** The encoded part of a share link (or a bare #deck= hash), else null. */
export function findShareCode(text) {
  const m = /#deck=([A-Za-z0-9_-]+)/.exec(String(text ?? ''));
  return m ? m[1] : null;
}

/** Decode a link's payload; null if it isn't a valid share. */
export async function decodeShare(code) {
  try {
    const json = new TextDecoder().decode(await pipe(fromB64Url(code), new DecompressionStream('deflate-raw')));
    const p = JSON.parse(json);
    if (p?.v !== VERSION || typeof p.m !== 'object') return null;
    return p;
  } catch {
    return null;
  }
}
