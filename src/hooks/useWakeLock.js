import { useEffect, useState } from 'react';

/** Keep the screen awake while `on`. Returns whether it's holding right now. */
export function useWakeLock(on) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!on || !navigator.wakeLock) return undefined;
    let lock = null, live = true;
    const ask = async () => {
      if (!live || lock || document.visibilityState !== 'visible') return;
      try {
        const got = await navigator.wakeLock.request('screen');
        if (!live) { got.release(); return; }
        lock = got;
        setHeld(true);
        // The browser lets go when the page is hidden; ask again on return.
        got.addEventListener('release', () => { lock = null; if (live) setHeld(false); });
      } catch { /* low battery, or not allowed */ }
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', ask);
      lock?.release().catch(() => {});
      setHeld(false);
    };
  }, [on]);
  return held;
}
