import { setPlace } from '../hooks/usePlace';

// A deck saved from a link page, on its way into the app. It waits in this tab
// while you sign in, then the app opens it as a new deck.
const KEY = 'card-manager-linked-deck';

export const isDeckLink = () => !window.__electron__ && /\/deck$/.test(window.location.pathname);

export function keepForApp(deck) {
  try { sessionStorage.setItem(KEY, JSON.stringify(deck)); } catch { /* storage blocked */ }
  setPlace('page', 'decks');
}
export function keptDeck() {
  try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; }
}
export function forgetKeptDeck() {
  try { sessionStorage.removeItem(KEY); } catch { /* storage blocked */ }
}
