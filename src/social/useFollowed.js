import { useState } from 'react';
import { useGame } from '../games/GameContext';
import { FOLLOW_SEEN_KEY, storageKeys } from '../games/storage';
import { useStoredState } from '../hooks/useStoredState';
import { cleanFollowed, seenOf } from '../utils/followEvents';

const NONE = {};
const readSeen = () => { try { return JSON.parse(localStorage.getItem(FOLLOW_SEEN_KEY)) ?? {}; } catch { return {}; } };
/** What this device has told you about an event, or null. */
export const seenEvent = (id) => readSeen()[id] ?? null;
/** Remember it, for the events still followed. */
export function saveSeen(id, seen, followed) {
  const next = Object.fromEntries(Object.entries({ ...readSeen(), [id]: seen }).filter(([k]) => k === id || k in followed));
  try { localStorage.setItem(FOLLOW_SEEN_KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
}

/** The events you follow → { followed: { id: startsAt }, toggle(event) }. Saved with your data, so every device follows them. */
export function useFollowed() {
  const [stored, setStored] = useStoredState(storageKeys(useGame().id).followed, NONE);
  const [now] = useState(() => Date.now());
  const followed = cleanFollowed(stored, now);
  function toggle(event) {
    const { [event.id]: on, ...rest } = followed;
    if (on) return setStored(rest);
    const next = { ...rest, [event.id]: event.startsAt };
    saveSeen(event.id, seenOf(event.play), next); // only news from here on
    setStored(next);
    // For when the site is open behind something else. Saying no still leaves the toasts.
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  }
  return { followed, toggle };
}
