import { THEME_KEY } from '../games/storage';
import furyArt from '../rune-images/Fury-Showcase.jpg';
import calmArt from '../rune-images/Calm-Showcase.jpg';
import mindArt from '../rune-images/Mind-Showcase.jpg';
import bodyArt from '../rune-images/Body-Showcase.jpg';
import chaosArt from '../rune-images/Chaos-Showcase.jpg';
import orderArt from '../rune-images/Order-Showcase.jpg';
import piltoverArt from '../piltover-art/workshop.png';
import zaunArt from '../zaun-art/lanes.png';
import noxusArt from '../noxus-art/bastion.png';
import { setThemeFx } from './themeFx';
import { reduceMotion } from '../utils/displayPrefs';
import './piltover.css';
import './zaun.css';
import './noxus.css';

// App themes, all drawn from Riftbound: the original Rift violet plus one per
// domain. Colors live in index.css under [data-theme="<id>"]; `art` is that
// domain's rune, shown faded behind the header (see <ThemeBackdrop/>).
// Piltover and Zaun are the city-pair specials: Piltover is a hextech
// workshop at night in pixel art (piltover.css); Zaun is a rainy
// neon street outside The Last Drop (zaun.css). Noxus is the Immortal Bastion at dusk in
// pixel art, with waving standards and embers (noxus.css). Effects live in themeFx.js.
export const THEMES = [
  { id: 'rift',  name: 'Rift',  blurb: 'The original violet',       art: null },
  { id: 'fury',  name: 'Fury',  blurb: 'Red · aggression & fire',   art: furyArt },
  { id: 'calm',  name: 'Calm',  blurb: 'Green · patience & nature', art: calmArt },
  { id: 'mind',  name: 'Mind',  blurb: 'Blue · cunning & arcana',   art: mindArt },
  { id: 'body',  name: 'Body',  blurb: 'Orange · strength & will',  art: bodyArt },
  { id: 'chaos', name: 'Chaos', blurb: 'Purple · trickery & void',  art: chaosArt },
  { id: 'order', name: 'Order', blurb: 'Gold · law & radiance',     art: orderArt },
  { id: 'piltover', name: 'Piltover', blurb: 'The workshop · brass & hextech', art: piltoverArt, special: true },
  { id: 'zaun',     name: 'Zaun',     blurb: 'The Undercity · neon & rain', art: zaunArt, special: true },
  { id: 'noxus',    name: 'Noxus',    blurb: 'The Empire · the Bastion at dusk', art: noxusArt, special: true },
];

const DEFAULT_THEME = 'rift';
export const getTheme = (id) => THEMES.find((t) => t.id === id) ?? THEMES[0];

export function loadThemeId() {
  try { return getTheme(localStorage.getItem(THEME_KEY) ?? DEFAULT_THEME).id; }
  catch { return DEFAULT_THEME; }
}

// Sets the theme on <html> so every token in index.css follows it.
export function applyTheme(id) {
  const theme = getTheme(id);
  const root = document.documentElement;
  root.dataset.theme = theme.id;
  if (theme.art) root.style.setProperty('--theme-art', `url("${theme.art}")`);
  else root.style.removeProperty('--theme-art');
  setThemeFx(theme.id);
  try { localStorage.setItem(THEME_KEY, theme.id); } catch { /* ignore */ }
}

// Switch themes with a circular wipe growing from the click point (View
// Transitions); falls back to an instant switch.
export function switchTheme(id, origin) {
  if (!document.startViewTransition || reduceMotion()) { applyTheme(id); return; }
  const root = document.documentElement;
  root.style.setProperty('--vt-x', origin ? `${origin.x}px` : '50%');
  root.style.setProperty('--vt-y', origin ? `${origin.y}px` : '50%');
  document.startViewTransition(() => applyTheme(id));
}
