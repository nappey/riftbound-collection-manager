import { useCallback, useEffect, useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { cleanTeamEvents } from '../utils/teamEvents';

// The server looks at PlayRiftbound every half hour at most, so ask it rarely.
const FRESH_MS = 10 * 60 * 1000;
let kept = null; // { user, asked, data }: survives leaving the page and coming back

/**
 * The week's events teammates are signed up for (functions/events.js).
 * null unless signed in to the website as a team member.
 * → { state: 'loading' | 'ready' | 'error', events, refresh }
 */
export function useTeamEvents() {
  const sync = useSync();
  const ask = sync?.member ? sync.teamEvents : null;
  const user = sync?.user?.id, name = sync?.user?.name;
  const [got, setGot] = useState(kept);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!ask || (kept?.user === user && Date.now() - kept.asked < FRESH_MS)) return;
    try {
      const data = await ask();
      kept = { user, asked: Date.now(), data };
      setGot(kept);
      setFailed(false);
    } catch { setFailed(true); }
  }, [ask, user]);

  useEffect(() => {
    const look = () => { if (document.visibilityState === 'visible') load(); };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [load]);

  if (!ask) return null;
  const mine = got?.user === user ? got : null;
  return { state: mine ? 'ready' : failed ? 'error' : 'loading', events: mine ? cleanTeamEvents(mine.data, name) : [], refresh: load };
}
