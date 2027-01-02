// The deck builder's tips (components/DeckTips.jsx): what each says, what it
// points at, and how we can tell you've tried it.
//
// `now` is what the builder is showing: { filter, cards, canRedo, stage, view, pane }.
// at: the things to point at, the first one on screen wins. go: the view it needs.
// side: where it goes if there's room, to keep off what you're trying.
// done(was, now): you did it, since this tip came up.

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform ?? '');
const CARDS = { view: 'build', pane: 'cards' };

const search = {
  id: 'search', title: 'Add cards by typing', go: CARDS, at: ['.db-lib-search'],
  done: (was, now) => now.filter !== '' && now.filter !== was.filter,
};
const changed = (was, now) => now.cards !== was.cards;

const DESKTOP = [
  { ...search, side: 'right', text: 'Type a card’s name, or how many you want and where: “3 gust side” and Enter puts three in your sideboard. Press / to jump here from anywhere.', tryIt: 'Type a card name.' },
  {
    id: 'add', title: 'Click to add, right-click to remove', go: CARDS, at: ['.db-lib-tile[data-swipe]', '.ws-lib-row'],
    text: 'Point at a card to add it to your sideboard or bench instead. The bench holds cards you’re still thinking about, and doesn’t count toward the deck.', tryIt: 'Add a card.', done: changed,
  },
  {
    id: 'move', title: 'Drag cards around, and take anything back', go: CARDS, at: ['.db-undo-group'],
    text: `Drag a card between the main deck, sideboard and bench, or off the deck to remove it. ${IS_MAC ? '⌘Z' : 'Ctrl+Z'} undoes any change.`, tryIt: 'Undo your last change.', done: (was, now) => now.canRedo && !was.canRedo,
  },
  {
    id: 'parts', title: 'See what’s left to do', go: CARDS, at: ['.db-health'],
    text: 'Each part of the deck turns to a tick when it’s finished. Click one to go straight to it.', tryIt: 'Open Battlefields.', done: (was, now) => now.stage !== was.stage,
  },
  {
    id: 'builds', title: 'Try ideas without losing this list', at: ['.db-tabs'],
    text: 'Builds keeps different versions of one deck side by side. Matchups shows how you do against each legend, and Details has your siding plans and notes.', tryIt: 'Open Builds.', done: (was, now) => now.view !== was.view && now.view !== 'build',
  },
  {
    id: 'play', title: 'Test it, share it, play it', at: ['.db-head-actions'],
    text: 'Playtest draws sample hands, Get link makes a page anyone can open, and Play keeps score and saves the result to your matchups. Find these tips again under ⋯.',
  },
];

const PHONE = [
  { ...search, text: 'Type a card’s name, or how many you want and where: “3 gust side” and Enter puts three in your sideboard.', tryIt: 'Type a card name.' },
  {
    id: 'add', title: 'Swipe cards in and out', go: CARDS, at: ['.db-lib-tile[data-swipe]', '.ws-lib-row'],
    text: 'Swipe a card right to add a copy and left to take one out. Tap it to choose the sideboard or bench instead.', tryIt: 'Add a card.', done: changed,
  },
  {
    id: 'parts', title: 'See what’s left to do', go: CARDS, at: ['.db-health'],
    text: 'Each part of the deck turns to a tick when it’s finished. Tap one to go straight to it.', tryIt: 'Open Battlefields.', done: (was, now) => now.stage !== was.stage,
  },
  {
    id: 'deck', title: 'Cards, deck and builds', at: ['.db-bottomnav'],
    text: 'Switch between picking cards and your deck. Builds keeps different versions side by side, and More has matchups, siding plans and scoring. Find these tips again under ⋯ at the top.', tryIt: 'Open your deck.', done: (was, now) => now.pane !== was.pane || now.view !== was.view,
  },
];

export const deckTips = (phone) => (phone ? PHONE : DESKTOP);

const GAP = 12, EDGE = 12;
/**
 * Where the tip goes: next to the thing it points at without covering it.
 * target: { left, top, right, bottom }, or null when it isn't on screen.
 * side: try 'right' or the bottom 'corner' first.
 * → { left, top }. With no room on any side it sits in the bottom corner.
 */
export function placeTip(target, { w, h }, { w: W, h: H }, side) {
  const clamp = (v, max) => Math.max(EDGE, Math.min(v, max - EDGE));
  const corner = { left: clamp(W - w - EDGE, W), top: clamp(H - h - EDGE, H) };
  if (!target || (side === 'corner' && target.bottom + GAP <= corner.top)) return corner;
  const left = clamp(target.left, W - w), top = clamp(target.top, H - h);
  const right = target.right + GAP + w + EDGE <= W && { left: target.right + GAP, top };
  if (side === 'right' && right) return right;
  if (target.bottom + GAP + h + EDGE <= H) return { left, top: target.bottom + GAP };
  if (right) return right;
  if (target.left - GAP - w >= EDGE) return { left: target.left - GAP - w, top };
  if (target.top - GAP - h >= EDGE) return { left, top: target.top - GAP - h };
  return corner;
}
