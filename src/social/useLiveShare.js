import { useCallback, useEffect, useMemo, useState } from 'react';
import { LIVE_HIDDEN_KEY } from '../games/storage';
import { sendLive } from '../sync/cloud';
import { createPublisher } from '../utils/liveMatch';

const hidden = () => { try { return localStorage.getItem(LIVE_HIDDEN_KEY) === '1'; } catch { return false; } };

/**
 * Shows the team the event you're playing. null unless you're a signed-in member.
 * → { on, state: 'off' | 'live' | 'offline' | 'unavailable', show(status | null), setOn(bool) }
 * Turning it off takes your status down; it's remembered on this device.
 */
export function useLiveShare(enabled) {
  const [on, setOnState] = useState(() => !hidden());
  const [state, setState] = useState('off');
  const [publisher] = useState(() => createPublisher(sendLive, { onState: setState }));

  // Locking the phone or switching apps can pause timers, so send what's waiting first.
  useEffect(() => {
    const now = () => { publisher.flush(); };
    const leaving = () => { if (document.visibilityState === 'hidden') now(); };
    document.addEventListener('visibilitychange', leaving);
    window.addEventListener('online', now);
    return () => { document.removeEventListener('visibilitychange', leaving); window.removeEventListener('online', now); };
  }, [publisher]);

  const show = useCallback((status) => { if (!status || on) publisher.set(status); }, [publisher, on]);
  const setOn = useCallback((next) => {
    try { if (next) localStorage.removeItem(LIVE_HIDDEN_KEY); else localStorage.setItem(LIVE_HIDDEN_KEY, '1'); } catch { /* storage blocked */ }
    setOnState(next);
    if (!next) publisher.set(null);
  }, [publisher]);
  return useMemo(() => (enabled ? { on, state, show, setOn } : null), [enabled, on, state, show, setOn]);
}
