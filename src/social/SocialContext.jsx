import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { getMyProfile, listMembers, listWaiting } from '../sync/cloud';
import { DEFAULT_GAME } from '../games';

// The team (everyone in the Discord server who has signed in), for the
// signed-in website user. Refreshed on focus and every minute while the page is visible
// — each check is a few small rows, so it stays far inside the free plan.

const SocialContext = createContext(null);
const POLL_MS = 60 * 1000;
const NONE = [];

// eslint-disable-next-line react-refresh/only-export-components
export function useSocial() {
  return useContext(SocialContext);
}

export function SocialProvider({ children }) {
  const sync = useSync();
  const userId = sync?.cloud && sync.member ? sync.user?.id ?? null : null;
  const [state, setState] = useState({ userId: null, profile: null, members: NONE, waiting: NONE, error: null });
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    // Suggestions waiting on your decks; the rest of the team page works without them.
    Promise.all([getMyProfile(), listMembers(), listWaiting(DEFAULT_GAME).catch(() => NONE)])
      .then(([profile, members, waiting]) => { if (live) setState({ userId, profile, members, waiting, error: null }); })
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

  const value = useMemo(() => {
    const mine = state.userId === userId;
    return {
      enabled: !!userId,
      userId,
      profile: mine ? state.profile : null,
      members: mine ? state.members : NONE,
      waiting: mine ? state.waiting : NONE, // deck ids, one per open suggestion
      error: mine ? state.error : null,
      refresh,
    };
  }, [state, userId, refresh]);

  return <SocialContext.Provider value={value}>{children}</SocialContext.Provider>;
}
