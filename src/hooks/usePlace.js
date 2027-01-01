import { useEffect, useState } from 'react';

// Where you are in the app (page, open deck, filters, scroll), kept for this
// browser tab only, so a refresh brings you back to the same spot.
const PREFIX = 'card-manager-place:';
const SCROLL = `${PREFIX}scroll`;

function read(key) {
  try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
}
function write(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
}
function forget(key) {
  try { sessionStorage.removeItem(key); } catch { /* storage blocked */ }
}

/**
 * useState that survives a refresh. Leaving the page it's on forgets it, so
 * coming back starts fresh; a refresh doesn't count, since it never unmounts.
 * `valid` drops a remembered value that no longer makes sense (a deleted deck).
 */
export function usePlace(name, initial, valid) {
  const key = PREFIX + name;
  const [value, setValue] = useState(() => {
    const saved = read(key);
    return saved != null && (!valid || valid(saved)) ? saved : initial;
  });
  useEffect(() => { write(key, value); }, [key, value]);
  useEffect(() => () => forget(key), [key]);
  return [value, setValue];
}

/** Set a place on a page that isn't open yet, so it opens there (a deck, a member). */
export function setPlace(name, value) {
  write(PREFIX + name, value);
}

const scroller = () => {
  const el = document.querySelector('.content');
  return el && el.scrollHeight > el.clientHeight + 1 ? el : document.scrollingElement;
};

/** Start a newly opened page from its top. */
export function scrollToTop() {
  scroller()?.scrollTo({ top: 0, behavior: 'instant' });
}

// Where the page was scrolled before this load, until it's been put back.
let pending = typeof window === 'undefined' ? null : read(SCROLL);
const GIVE_UP = 8000; // the page never got long enough again
const HOLD = 800;     // keep it there while late content settles

/** Puts the scroll position back after a refresh, once `ready` (content is showing). */
export function useKeepScroll(ready) {
  useEffect(() => {
    const save = () => write(SCROLL, pending ?? scroller()?.scrollTop ?? 0);
    window.addEventListener('pagehide', save);
    return () => window.removeEventListener('pagehide', save);
  }, []);

  useEffect(() => {
    if (!ready || !pending) { if (ready) pending = null; return undefined; }
    const started = Date.now();
    let reached = 0;
    const stop = () => {
      clearInterval(timer);
      for (const e of INPUTS) window.removeEventListener(e, cancel, true);
    };
    const cancel = () => { pending = null; stop(); }; // you've moved: leave the page alone
    const tick = () => {
      const el = scroller();
      if (el && Math.abs(el.scrollTop - pending) > 1) el.scrollTo({ top: pending, behavior: 'instant' });
      const there = el && Math.abs(el.scrollTop - pending) <= 1;
      if (there && !reached) reached = Date.now();
      if ((reached && Date.now() - reached > HOLD) || Date.now() - started > GIVE_UP) cancel();
    };
    const timer = setInterval(tick, 50);
    for (const e of INPUTS) window.addEventListener(e, cancel, true);
    return stop;
  }, [ready]);
}
const INPUTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
