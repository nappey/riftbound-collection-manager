// Service worker for the web deck builder: lets it open without a connection.
// vite.offline.js fills in the two values below at build time.
const VERSION = '__VERSION__';
const FILES = ['__FILES__'];

// One cache per release for the page itself, so the page and its scripts
// always belong together; the rest carry over between releases.
const SHELL = `shell-${VERSION}`;
const DATA = 'data-v1';
const FONTS = 'fonts-v1';
const IMAGES = 'card-images-v1'; // filled by the page, see offlineImages.js
const KEEP = [SHELL, DATA, FONTS, IMAGES];
const SNAPSHOT = ['cards.json', 'prices.json', 'meta.json', 'price-history.json'].map(f => `data/${f}`);
const SLOW_MS = 4000; // venue Wi-Fi that never answers counts as offline

const at = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    await shell.addAll(FILES.map(f => new Request(at(f), { cache: 'reload' })));
    const data = await caches.open(DATA);
    await Promise.all(SNAPSHOT.map(async (f) => {
      if (!(await data.match(at(f)))) await data.add(at(f)).catch(() => {});
    }));
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const ours = /^(shell-|data-v|fonts-v|card-images-v)/;
    for (const key of await caches.keys()) if (ours.test(key) && !KEEP.includes(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

// The network's answer, or the saved copy if the network fails or is slow.
async function networkFirst(request, saved, store) {
  const copy = await saved();
  const live = fetch(request).then(async (res) => {
    if (res.ok && store) await store(res.clone());
    return res;
  });
  if (!copy) return live;
  const slow = new Promise(resolve => setTimeout(() => resolve(copy), SLOW_MS));
  return Promise.race([live.then(res => (res.ok ? res : copy), () => copy), slow]);
}

async function cacheFirst(name, request) {
  const cache = await caches.open(name);
  const hit = await cache.match(request) ?? (name === SHELL ? await caches.match(request) : undefined);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone()).catch(() => {});
  return res;
}

async function cardImage(request) {
  const saved = async () => (await caches.open(IMAGES)).match(at(`card-image/${encodeURIComponent(request.url.split('?')[0])}`));
  if (!self.navigator.onLine) return (await saved()) ?? Response.error();
  try { return await fetch(request); } catch { return (await saved()) ?? Response.error(); }
}

// Alerts about followed events (functions/alerts.js). Skipped while the site is
// on screen, which shows its own; Safari insists on every one being shown.
const SAFARI = /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(self.navigator.userAgent);
const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* shown without details */ }
  e.waitUntil((async () => {
    if (!SAFARI && (await windows()).some((w) => w.visibilityState === 'visible')) return;
    await self.registration.showNotification(m.title ?? 'Event update', { body: m.body, tag: m.tag, renotify: !!m.tag, icon: at('icon-192.png') });
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const [open] = await windows();
    if (!open) return self.clients.openWindow(at('./?go=tournaments'));
    open.postMessage({ go: 'tournaments' });
    return open.focus();
  })());
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (request.mode === 'navigate') {
    // Not stored: the saved page must match the saved scripts of this release.
    if (url.href.startsWith(scope.href)) e.respondWith(networkFirst(request, async () => (await caches.open(SHELL)).match(at('./'))));
  } else if (url.origin === scope.origin) {
    if (!url.href.startsWith(scope.href)) return;
    if (url.pathname.startsWith(`${scope.pathname}data/`)) {
      const open = caches.open(DATA);
      e.respondWith(networkFirst(request, async () => (await open).match(url.href), async (res) => (await open).put(url.href, res)));
    } else e.respondWith(cacheFirst(SHELL, request));
  } else if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(cacheFirst(FONTS, request));
  } else if (request.destination === 'image') {
    e.respondWith(cardImage(request));
  }
});
