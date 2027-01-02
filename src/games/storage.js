// Per-game localStorage namespaces. Riftbound keeps its original literal keys
// so existing collections keep loading; every other game is prefixed by id.

// Device sync (see src/sync/). Not per-game: one sync file covers every game.
export const DEVICE_ID_KEY   = 'card-manager-device-id';
export const SYNC_META_KEY   = 'card-manager-sync-meta';   // { lastSavedAt, lastAppliedAt }
export const SYNC_BACKUP_KEY = 'card-manager-sync-backup'; // local data from before the last sync load
export const THEME_KEY = 'card-manager-theme'; // per-device appearance choice
export const DISPLAY_NAME_KEY = 'card-manager-display-name'; // shown to friends sharing the sync folder
// Discord bot link (see src/discord/). Per device — holds a bearer token, so
// it's deliberately NOT in storageKeys() or the sync snapshot.
export const DISCORD_LINK_KEY = 'card-manager-discord-link';
// Set Entry: how far into each set + domain slice you got, per game and device.
export const entryProgressKey = (gameId) => `card-manager-entry-progress:${gameId}`;
// Set Entry: step-through or grid view, per device.
export const ENTRY_VIEW_KEY = 'card-manager-entry-view';
// Deck builder: Classic or Workspace layout, per device.
export const DECK_LAYOUT_KEY = 'card-manager-deck-layout';

// Text size, contrast and motion, per device.
export const DISPLAY_PREFS_KEY = 'card-manager-display-prefs';
// The tournament round being played, per device, so a reload doesn't lose it.
export const TOURNAMENT_KEY = 'card-manager-tournament-round';
// Minutes on the round clock at events (0 = no clock), per device.
export const ROUND_MINUTES_KEY = 'card-manager-round-minutes';
// Set to '1' to keep events you play from showing live to the team, per device.
export const LIVE_HIDDEN_KEY = 'card-manager-live-hidden';

// What you've been told about events you follow, per device (utils/followEvents.js).
export const FOLLOW_SEEN_KEY = 'card-manager-follow-seen';

// The followed events the server was last told about, per device (social/push.js).
export const PUSH_SENT_KEY = 'card-manager-follows-sent';

// Fired after a hook-managed key changes, so the app can mirror it to sync.
export const DATA_CHANGED_EVENT = 'card-manager-data-changed';

export function storageKeys(gameId) {
  const p = gameId; // 'riftbound' → the legacy keys below, byte-for-byte
  return {
    collection: `${p}-collection`,
    foil:       `${p}-collection-foil`,
    lf:         `${p}-looking-for`,
    uft:        `${p}-up-for-trade`,
    decks:      `${p}-decks`,
    merchant:   `${p}-merchant`,
    vendor:     `${p}-merchant-vendor`,
    oppNotes:   `${p}-opponent-notes`,  // { legendId: text } — shared by every deck
    alerts:     `${p}-price-alerts`,    // { cardId: { target, notifiedAt } }
    goals:      `${p}-set-goals`,       // { setId: true }
    tips:       `${p}-tips-seen`,       // { deckBuilder: true }: tours you've closed
    addedEvents: `${p}-added-events`,   // events added by link, as functions/events.js gave them
    followed:   `${p}-followed-events`, // { event id: when it starts }: events you get toasts about
  };
}
