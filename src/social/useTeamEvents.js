import { useCallback, useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from 'react';
import { useGame } from '../games/GameContext';
import { storageKeys } from '../games/storage';
import { useStoredState } from '../hooks/useStoredState';
import { useSync } from '../sync/SyncContext';
import { eventIdFrom, KEEP_MS } from '../utils/playRiftbound';
import { cleanAdded, cleanTeamEvents, isUnderWay, MAX_ADDED, withAdded, withPlay } from '../utils/teamEvents';

// The server looks at PlayRiftbound every half hour at most, so ask it rarely.
const FRESH_MS = 10 * 60 * 1000;
let kept = null; // { user, asked, data }: survives leaving the page and coming back
let looked = null; // { ids, asked, events }: the same for events added by link
let begun = null; // { user, asked, events }: everyone's rounds at events that have started
// Every page showing rounds sees each new look, whichever of them asked.
const watching = new Set();
const watch = (fn) => { watching.add(fn); return () => watching.delete(fn); };
const setBegun = (next) => { begun = next; watching.forEach((fn) => fn()); };
const ROUND_MS = 60 * 1000; // how often, while one is being played
const MAX_LOOKED = 30; // what the server takes at once
const NONE = [];
const upcoming = (list) => list.filter((e) => Date.now() - Date.parse(e.startsAt) < KEEP_MS);

/**
 * The week's events teammates are signed up for (functions/events.js), and the
 * ones you or they added by link. Yours are saved with your data and shared with the team.
 * null unless signed in to the website as a team member.
 * Events that have started carry everyone's rounds as play (cleanPlay()), looked at every minute while one is on.
 * follow: ids to look at every minute too; background: even while the page is hidden.
 * → { state: 'loading' | 'ready' | 'error', events, started, now, refresh, add(link), remove(id) }
 * add() resolves to null, or to what went wrong.
 */
export function useTeamEvents({ follow = '', background = false } = {}) {
  const sync = useSync();
  const ask = sync?.member ? sync.teamEvents : null;
  const user = sync?.user?.id, name = sync?.user?.name;
  const [got, setGot] = useState(kept);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const gameId = useGame().id, friends = sync?.friends;
  const [stored, setStored] = useStoredState(storageKeys(gameId).addedEvents, NONE);
  const lists = useMemo(() => [
    { by: null, events: cleanAdded(stored) },
    ...(friends ?? NONE).map((f) => ({ by: f.name, events: f.games?.[gameId]?.addedEvents ?? NONE })),
  ], [stored, friends, gameId]);

  // Their sign-ups as of now. The saved copies show until then.
  const [latest, setLatest] = useState(looked);
  const ids = useMemo(() => [...new Set(lists.flatMap((l) => upcoming(l.events).map((e) => e.id)))].slice(0, MAX_LOOKED).join(','), [lists]);
  useEffect(() => {
    if (!ask || !ids || (looked?.ids === ids && Date.now() - looked.asked < FRESH_MS)) return;
    ask({ ids: ids.split(',') }).then((data) => { looked = { ids, asked: Date.now(), events: data.events }; setLatest(looked); }, () => { /* the saved copies will do */ });
  }, [ask, ids]);

  async function add(link) {
    const id = eventIdFrom(link);
    if (!id) return "That isn't a PlayRiftbound event link. It should look like playriftbound.com/en-US/events/123…";
    const mine = upcoming(lists[0].events);
    const who = lists.find((l) => l.events.some((e) => e.id === id));
    if (who) return who.by === null ? 'You already added that event.' : `${who.by} already added that event.`;
    if (mine.length >= MAX_ADDED) return `You can add up to ${MAX_ADDED} events. Remove one first.`;
    let event;
    try { [event] = (await ask({ ids: [id] })).events; } catch { return "Couldn't reach PlayRiftbound. Try again in a moment."; }
    if (!event) return "PlayRiftbound doesn't have an event at that link.";
    if (!upcoming([event]).length) return `${event.name} has already been played. To record it, start an event below.`;
    setStored([...mine, event]);
    return null;
  }
  const remove = (id) => setStored(lists[0].events.filter((e) => e.id !== id));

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

  const mine = got?.user === user ? got : null;
  const listed = useMemo(() => {
    const fresh = new Map((latest?.events ?? NONE).map((e) => [e.id, e]));
    const added = lists.map((l) => ({ by: l.by, events: cleanTeamEvents({ events: l.events.map((e) => fresh.get(e.id) ?? e) }, name) }));
    return withAdded(mine ? cleanTeamEvents(mine.data, name) : NONE, added, now);
  }, [mine, lists, latest, name, now]);

  const rounds = useSyncExternalStore(watch, () => begun);
  const started = useMemo(() => (rounds?.user === user ? cleanTeamEvents(rounds, name) : NONE), [rounds, user, name]);
  const events = useMemo(() => withPlay(listed, started, now), [listed, started, now]);
  const onNow = [...new Set([...(follow ? follow.split(',') : NONE), ...events.filter((e) => isUnderWay(e, now)).map((e) => e.id)])].join(',');
  const lookAtRounds = useEffectEvent(() => {
    const at = Date.now();
    setNow(at); // clocks, and events that have just begun
    if (!ask || (document.visibilityState !== 'visible' && !background)) return;
    if (begun?.user === user && at - begun.asked < (onNow ? ROUND_MS - 5000 : FRESH_MS)) return;
    const was = begun;
    setBegun({ events: was?.user === user ? was.events : NONE, user, asked: at }); // one look at a time
    ask({ started: onNow ? onNow.split(',').slice(0, MAX_LOOKED) : [] }).then((data) => { setBegun({ user, asked: at, events: data.events }); }, () => { /* the last look will do; asked again in a minute */ });
  });
  const ready = !!mine;
  useEffect(() => {
    if (!ready) return undefined; // the week's list says what has started
    const look = () => lookAtRounds();
    look();
    const id = setInterval(look, 30 * 1000);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', look); };
  }, [ready, onNow]);

  if (!ask) return null;
  return { state: mine ? 'ready' : failed ? 'error' : 'loading', events, started, now, refresh: load, add, remove };
}
