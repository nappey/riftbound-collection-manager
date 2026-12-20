import riftbound from './riftbound';

export const GAMES = { riftbound };
export const GAME_IDS = Object.keys(GAMES);
export const DEFAULT_GAME = 'riftbound';

export function getGame(id) {
  return GAMES[id] ?? GAMES[DEFAULT_GAME];
}
