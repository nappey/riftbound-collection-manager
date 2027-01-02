import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { listLive, listMembers, listWaiting } from '../sync/cloud';
import { DEFAULT_GAME } from '../games';

// The team (everyone in the Discord server who has signed in), for the
// signed-in website user. Refreshed on focus and every minute while the page is visible
// — each check is a few small rows, so it stays far inside the free plan.

const SocialContext = createContext(null);
const POLL_MS = 60 * 1000;
// Live matches: how often to look. Only someone actually playing, with Home or Members
// open, brings it down to the short one; Members looks a little more often otherwise.
const LIVE_MS = 5 * 1000, WATCH_MS = 20 * 1000;
const NONE = [];

// eslint-disable-next-line react-refresh/only-export-components
export function useSocial() {
  return useContext(SocialContext);
}

export function SocialProvider({ children }) {
  const sync = useSync();
  const userId = sync?.cloud && sync.member ? sync.user?.id ?? null : null;
  const [state, setState] = useState({ userId: null, members: NONE, waiting: NONE, error: null });
  const [version, setVersion] = useState(0);
  const [live, setLive] = useState({ userId: null, rows: NONE, off: false });
  const [watching, setWatching] = useState(null); // 'home' or 'members' while that page is open
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    // Suggestions waiting on your decks; the rest of the team page works without them.
    Promise.all([listMembers(), listWaiting(DEFAULT_GAME).catch(() => NONE)])
      .then(([members, waiting]) => { if (live) setState({ userId, members, waiting, error: null }); })
      .catch((e) => { if (live) setState((s) => ({ ...s, userId, error: e?.message ?? String(e) })); });
    return () => { live = false; };
  }, [userId, version]);

  useEffect(() => {
    if (!userId) return undefined;
    const tick = () => { if (document.visibilityState === 'visible') refresh(); };
    const id = setInterval(tick, POLL_MS);
    window.addEventListener('focus', tick);
    return () => { clearInterval(id); window.removeEventListener('focus', tick); };
  }, [userId, refresh]);

  const anyLive = live.userId === userId && live.rows.length > 0;
  const liveOff = live.off; // the database doesn't have live matches yet
  const liveEvery = watching && anyLive ? LIVE_MS : watching === 'members' ? WATCH_MS : POLL_MS;
  useEffect(() => {
    if (!userId || liveOff) return undefined;
    let on = true, busy = false;
    const look = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        const rows = await listLive(DEFAULT_GAME);
        if (on) setLive({ userId, rows, off: false });
      } catch (e) {
        if (on && e?.notSetUp) setLive({ userId, rows: NONE, off: true });
      }
      busy = false;
    };
    look();
    const id = setInterval(look, liveEvery);
    window.addEventListener('focus', look);
    return () => { on = false; clearInterval(id); window.removeEventListener('focus', look); };
  }, [userId, liveEvery, liveOff]);

  const value = useMemo(() => {
    const mine = state.userId === userId;
    return {
      enabled: !!userId,
      userId,
      members: mine ? state.members : NONE,
      waiting: mine ? state.waiting : NONE, // deck ids, one per open suggestion
      error: mine ? state.error : null,
      live: live.userId === userId ? live.rows : NONE, // everyone playing an event, you included
      setWatching,
      refresh,
    };
  }, [state, live, userId, refresh]);

  return <SocialContext.Provider value={value}>{children}</SocialContext.Provider>;
}
