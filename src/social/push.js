import { useSyncExternalStore } from 'react';
import { dropPushDevice, pushKey, savePushDevice, sendFollows } from '../sync/cloud';
import { PUSH_SENT_KEY } from '../games/storage';
import { fromBase64, toBase64 } from '../utils/webPush';

// Alerts that arrive with the site closed (functions/alerts.js). The browser
// signs up once you've allowed notifications; the server is told which events
// you follow whenever that changes.

// 'on' | 'off' (not asked yet, or not ready) | 'blocked' | 'install' (iPhone: only from the Home Screen) | 'none' (this browser can't)
let state = 'off';
const listeners = new Set();
const set = (next) => { if (next !== state) { state = next; listeners.forEach((l) => l()); } };
export const usePush = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);

const iPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const able = () => 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';

let busy = null;
/** Sign this browser up, if you've allowed it. Safe to call often. */
export function signUp() {
  if (!able()) { set(iPhone() && !navigator.standalone ? 'install' : 'none'); return; }
  if (Notification.permission === 'denied') { set('blocked'); return; }
  if (Notification.permission !== 'granted' || state === 'on' || busy) return;
  busy = (async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const key = reg && await pushKey();
    if (!key) return; // not installed yet, or the database isn't set up
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && toBase64(sub.options.applicationServerKey ?? new ArrayBuffer(0)) !== key) { await sub.unsubscribe(); sub = null; }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64(key) });
    const { keys } = sub.toJSON();
    await savePushDevice({ endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth });
    set('on');
  })().catch((e) => console.warn('Alerts:', e?.message ?? e)).finally(() => { busy = null; });
}

/** Ask, from a click. Saying no still leaves the toasts. */
export async function askForAlerts() {
  if (able() && Notification.permission === 'default') await Notification.requestPermission().catch(() => {});
  signUp();
}

const sent = () => { try { return localStorage.getItem(PUSH_SENT_KEY); } catch { return null; } };
/** Tell the server what this account follows, if it has changed here. */
export async function shareFollows(userId, followed) {
  const now = JSON.stringify([userId, followed]), before = sent();
  if (now === before || (!before && !Object.keys(followed).length)) return;
  try {
    await sendFollows(followed);
    localStorage.setItem(PUSH_SENT_KEY, now);
  } catch (e) { console.warn('Alerts:', e?.message ?? e); } // tried again next visit
}

/** Signing out: this browser stops getting your alerts. */
export async function signOffPush() {
  try {
    localStorage.removeItem(PUSH_SENT_KEY);
    const sub = able() && await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    if (!sub) return;
    await dropPushDevice(sub.endpoint);
    await sub.unsubscribe();
  } catch { /* the push service drops it in the end */ }
  set('off');
}
