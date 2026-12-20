// Saves a small copy of every card picture the decks use, so decks still look
// right without a connection. The picture hosts don't allow pages to read
// their files, so the copies come through wsrv.nl, like the deck image export.
const CACHE = 'card-images-v1'; // same name as in sw.template.js
const MAX = 800;
const AT_ONCE = 4;

const keyOf = (url) => new URL(`card-image/${encodeURIComponent(url.split('?')[0])}`, document.baseURI).href;

/** Every card id a deck mentions: lists, builds, siding plans. */
export function deckCardIds(deck, known) {
  const ids = new Set();
  const walk = (v) => {
    if (typeof v === 'string') { if (known.has(v)) ids.add(v); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (known.has(k)) ids.add(k); walk(x); }
  };
  walk({ ...deck, log: null, notes: null, matches: null });
  return ids;
}

/** Save missing pictures and drop ones no deck uses. Stops when `signal` aborts. */
export async function saveDeckImages(urls, signal) {
  if (!('caches' in window) || !navigator.serviceWorker?.controller || navigator.connection?.saveData || !navigator.onLine) return;
  // Pictures that ship with the page (rune art): the service worker keeps any it fetches.
  const full = [...new Set(urls)].map(u => new URL(u, document.baseURI).href);
  for (const u of full) if (u.startsWith(window.location.origin)) fetch(u).catch(() => { /* next visit */ });
  const cache = await caches.open(CACHE);
  const want = new Map(full.filter(u => u.startsWith('https:') && !u.startsWith(window.location.origin)).slice(0, MAX).map(u => [keyOf(u), u]));
  const have = new Set((await cache.keys()).map(r => r.url));
  for (const key of have) if (!want.has(key)) await cache.delete(key);
  const todo = [...want].filter(([key]) => !have.has(key));
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (todo.length && !signal.aborted) {
      const [key, url] = todo.pop();
      try {
        const res = await fetch(`https://wsrv.nl/?url=${encodeURIComponent(url)}&w=360&we&output=webp`, { signal });
        if (res.ok) await cache.put(key, res);
      } catch { /* tried again on the next visit */ }
    }
  }));
}
