// Your own artwork for cards that have none (or that you'd rather replace) —
// e.g. rune printings TCGplayer has no photo of. Images are resized and kept
// in IndexedDB on this device (they're too big for localStorage alongside the
// collection), keyed by card id; the app swaps them into each card's
// media.image_url so they show everywhere the card does, exports included.
const DB_NAME = 'card-manager-custom-art';
const STORE = 'art';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

/** Every saved image → { [cardId]: dataUrl }. Empty if IndexedDB is unavailable. */
export async function loadCustomArt() {
  try {
    const db = await openDb();
    const store = db.transaction(STORE).objectStore(STORE);
    const [keys, values] = await Promise.all([
      new Promise((res, rej) => { const r = store.getAllKeys(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }),
      new Promise((res, rej) => { const r = store.getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }),
    ]);
    return Object.fromEntries(keys.map((k, i) => [k, values[i]]));
  } catch {
    return {};
  }
}

export async function saveCustomArt(cardId, dataUrl) {
  const db = await openDb();
  const tx = db.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).put(dataUrl, cardId);
  await done(tx);
}

export async function deleteCustomArt(cardId) {
  const db = await openDb();
  const tx = db.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).delete(cardId);
  await done(tx);
}

/**
 * Read an image file and shrink it to fit a card (744×1039, the size of the
 * official scans), as a JPEG data URL — typically 100–250 KB.
 */
export async function imageFileToDataUrl(file, { maxW = 744, maxH = 1039, quality = 0.9 } = {}) {
  if (!file?.type?.startsWith('image/')) throw new Error('That file isn’t an image');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Couldn’t read that image'));
      el.src = url;
    });
    const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000'; // JPEG has no transparency
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Cards with saved art swapped in (flagged `_customArt`), same array if none. */
export function applyCustomArt(cards, art) {
  if (!art || !Object.keys(art).length) return cards;
  return cards.map((c) => (art[c.id]
    ? { ...c, media: { ...c.media, image_url: art[c.id], fallback_image_url: null }, _customArt: true }
    : c));
}
