import sheet from '../assets/nav-icons.png';

// The navigation's pixel icons, drawn in Aseprite (assets/nav-icons.aseprite):
// one row of 20px cells in this order. They show at exactly 20px so the pixels
// stay sharp.
const CELLS = ['collection', 'entry', 'shopping', 'stats', 'export', 'decks', 'deckcheck', 'trade', 'merchant',
  'friends-home', 'friends-decks', 'friends-borrow', 'friends-wanted', 'settings', 'search', 'tournaments', 'home'];
const SAME = { friends: 'friends-home' };

export default function NavIcon({ id }) {
  const cell = CELLS.indexOf(SAME[id] ?? id);
  if (cell < 0) return null;
  return <i className="nav-pic" aria-hidden="true" style={{ backgroundImage: `url("${sheet}")`, backgroundPositionX: cell * -20 }} />;
}
