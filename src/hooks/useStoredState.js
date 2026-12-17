import { useCallback, useEffect, useRef, useState } from 'react';
import { DATA_CHANGED_EVENT } from '../games/storage';

function readKey(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}

// State saved under one localStorage key (JSON). Used for small per-game data
// that lives outside App's main state — opponent notes, price alerts, set
// goals. Each save fires DATA_CHANGED_EVENT so sync picks it up, and other
// views using the same key (or a sync load) refresh it.
export function useStoredState(key, fallback) {
  // `dirty` marks a local change that still needs writing; values read from
  // storage are never written back (so switching games can't cross-write).
  const [state, setState] = useState(() => ({ key, value: readKey(key, fallback), dirty: false }));
  const self = useRef(Symbol('stored-state'));
  const fallbackRef = useRef(fallback);

  let current = state;
  if (state.key !== key) {
    current = { key, value: readKey(key, fallback), dirty: false };
    setState(current);
  }

  useEffect(() => {
    if (!state.dirty) return;
    try { localStorage.setItem(state.key, JSON.stringify(state.value)); } catch { /* storage full */ }
    window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { key: state.key, source: self.current } }));
  }, [state]);

  useEffect(() => {
    const onChange = (e) => {
      if (e.detail?.key !== key || e.detail?.source === self.current) return;
      setState({ key, value: readKey(key, fallbackRef.current), dirty: false });
    };
    window.addEventListener(DATA_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, onChange);
  }, [key]);

  const setValue = useCallback((next) => setState(s => ({
    key: s.key, dirty: true,
    value: typeof next === 'function' ? next(s.value) : next,
  })), []);
  return [current.value, setValue];
}
