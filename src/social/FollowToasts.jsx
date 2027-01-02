import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import { useSync } from '../sync/SyncContext';
import { isOnSoon, newsOf, seenOf } from '../utils/followEvents';
import { saveSeen, seenEvent, useFollowed } from './useFollowed';
import { useTeamEvents } from './useTeamEvents';
import './followToasts.css';

// Toasts about the events you follow, on any page: a new round's pairings,
// results, and how it ended. While the site is open in the background and
// you've allowed it, the browser shows them instead.

const SHOW_MS = 12 * 1000, MOST = 3;
// Kept out here because the whole app is rebuilt when synced data arrives, often just after it opens.
let toasts = [];
const watching = new Set();
const watch = (fn) => { watching.add(fn); return () => watching.delete(fn); };
const setToasts = (next) => { toasts = next; watching.forEach((fn) => fn()); };
const close = (key) => setToasts(toasts.filter((x) => x.key !== key));

const mayNotify = () => typeof Notification !== 'undefined' && Notification.permission === 'granted';

async function notify(title, body, tag, onOpen) {
  try {
    const n = new Notification(title, { body, tag });
    n.onclick = () => { window.focus(); onOpen(); n.close(); };
  } catch { // phones only allow it through the service worker
    const reg = await navigator.serviceWorker?.getRegistration().catch(() => null);
    reg?.showNotification(title, { body, tag }).catch(() => { /* not allowed after all */ });
  }
}

/** onOpen(): show the events page. */
export default function FollowToasts({ onOpen }) {
  const member = useSync()?.member;
  const { followed } = useFollowed();
  const [now, setNow] = useState(() => Date.now());
  const any = Object.keys(followed).length > 0;
  useEffect(() => {
    if (!any) return undefined;
    const id = setInterval(() => setNow(Date.now()), 60 * 1000);
    return () => clearInterval(id);
  }, [any]);
  // Nothing is asked for until an event you follow is about to start.
  const on = Object.keys(followed).filter((id) => isOnSoon(followed[id], now));
  return member && on.length > 0 ? <Watcher ids={on.join(',')} followed={followed} onOpen={onOpen} /> : null;
}

function Watcher({ ids, followed, onOpen }) {
  const started = useTeamEvents({ follow: ids, background: mayNotify() })?.started;
  const shown = useSyncExternalStore(watch, () => toasts);

  const tell = useEffectEvent(() => {
    const fresh = [];
    for (const event of started ?? []) {
      if (!ids.split(',').includes(event.id)) continue;
      const seen = seenEvent(event.id), news = newsOf(event, seen), next = seenOf(event.play);
      if (JSON.stringify(seen) === JSON.stringify(next)) continue;
      saveSeen(event.id, next, followed);
      if (!news) continue;
      if (document.visibilityState !== 'visible' && mayNotify()) notify(`${event.name}: ${news.title}`, news.lines.join('\n'), event.id, onOpen);
      else fresh.push({ key: `${event.id}/${Date.now()}`, id: event.id, name: event.name, ...news });
    }
    // An event's newer toast replaces its older one.
    if (fresh.length) setToasts([...toasts.filter((x) => !fresh.some((f) => f.id === x.id)), ...fresh].slice(-MOST));
  });
  useEffect(() => {
    const id = setTimeout(() => tell(), 0);
    return () => clearTimeout(id);
  }, [started]);

  return (
    <div className="ft" role="status">
      {shown.map((t) => <Toast key={t.key} toast={t} onClose={() => close(t.key)} onOpen={() => { close(t.key); onOpen(); }} />)}
    </div>
  );
}

function Toast({ toast, onClose, onOpen }) {
  const [held, setHeld] = useState(false); // stays while you're reading it
  const leave = useEffectEvent(onClose);
  useEffect(() => {
    if (held) return undefined;
    const id = setTimeout(() => leave(), SHOW_MS);
    return () => clearTimeout(id);
  }, [held]);
  return (
    <div className="ft-toast" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <button type="button" className="ft-open" onClick={onOpen}>
        <b>{toast.title}</b>
        <small>{toast.name}</small>
        {toast.lines.slice(0, 4).map((l, i) => <span key={i}>{l}</span>)}
        {toast.lines.length > 4 && <span>and {toast.lines.length - 4} more</span>}
      </button>
      <button type="button" className="ft-x" onClick={onClose} aria-label="Dismiss">✕</button>
    </div>
  );
}
