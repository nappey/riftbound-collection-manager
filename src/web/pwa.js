// Offline use and installing, for the published page only (see sw.template.js).
import { useSyncExternalStore } from 'react';
import { setPlace } from '../hooks/usePlace';

let installEvent = null;
const listeners = new Set();
const changed = () => listeners.forEach(l => l());

export function startPwa() {
  // Opened from an alert (sw.template.js): start on that page.
  const url = new URL(window.location.href);
  if (url.searchParams.get('go') === 'tournaments') {
    setPlace('page', 'tournaments');
    url.searchParams.delete('go');
    window.history.replaceState(null, '', url);
  }
  // Chrome and Edge offer this before the page has drawn; keep it for the menu.
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; changed(); });
  window.addEventListener('appinstalled', () => { installEvent = null; changed(); });
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => { /* the page still works online */ }); });
  }
}

const subscribeInstall = (l) => { listeners.add(l); return () => listeners.delete(l); };
export const useCanInstall = () => useSyncExternalStore(subscribeInstall, () => !!installEvent);
export async function install() {
  const e = installEvent;
  if (!e) return;
  installEvent = null;
  changed();
  await e.prompt();
}

const subscribeOnline = (l) => {
  window.addEventListener('online', l);
  window.addEventListener('offline', l);
  return () => { window.removeEventListener('online', l); window.removeEventListener('offline', l); };
};
export const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine);
