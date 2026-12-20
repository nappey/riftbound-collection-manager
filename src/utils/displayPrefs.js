import { DISPLAY_PREFS_KEY } from '../games/storage';

// Text size, contrast and motion, per device. Applied to <html>: --ts scales
// every font size (see vite.textScale.js), and index.css reads the attributes.
export const TEXT_SIZES = [['1', 'Normal'], ['1.12', 'Large'], ['1.25', 'Larger']];
const DEFAULTS = { text: '1', contrast: 'normal', motion: 'system' };

export function loadDisplayPrefs() {
  try {
    const p = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(DISPLAY_PREFS_KEY)) };
    return {
      text: TEXT_SIZES.some(([v]) => v === p.text) ? p.text : DEFAULTS.text,
      contrast: p.contrast === 'high' ? 'high' : 'normal',
      motion: p.motion === 'reduce' ? 'reduce' : 'system',
    };
  } catch { return DEFAULTS; }
}

export function applyDisplayPrefs(p = loadDisplayPrefs()) {
  const root = document.documentElement;
  root.style.setProperty('--ts', p.text);
  root.dataset.contrast = p.contrast;
  root.dataset.motion = p.motion;
}

export function saveDisplayPrefs(p) {
  try { localStorage.setItem(DISPLAY_PREFS_KEY, JSON.stringify(p)); } catch { /* this session only */ }
  applyDisplayPrefs(p);
}

/** Less motion, from this app's setting or the system's. */
export const reduceMotion = () => document.documentElement.dataset.motion === 'reduce'
  || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
