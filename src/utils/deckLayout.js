// Which deck builder layout to show. Both run the same deck logic; only the
// screen differs. Chosen in the builder's header or Settings, per device.
import { DECK_LAYOUT_KEY } from '../games/storage';

export const DECK_LAYOUTS = [
  {
    id: 'classic',
    name: 'Classic',
    blurb: 'Card grid with chip filters; the deck shown as card images.',
  },
  {
    id: 'workspace',
    name: 'Workspace',
    blurb: 'Filter sidebar, card pool and a compact deck list side by side.',
  },
];

const DEFAULT_LAYOUT = 'classic';

export function loadDeckLayout() {
  try {
    const id = localStorage.getItem(DECK_LAYOUT_KEY);
    return DECK_LAYOUTS.some((l) => l.id === id) ? id : DEFAULT_LAYOUT;
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function saveDeckLayout(id) {
  try { localStorage.setItem(DECK_LAYOUT_KEY, id); } catch { /* per-device convenience only */ }
}
