I want to create a collection manager for riftbound cards. I want all the cards to be pulled in and have a very simple ui. Where I can group by playsets(3) per set. and when I have just a playset it recognizes that but if I have more it shows that I have a playset plus how ever many extra.

The app covers Riftbound only. All game-specific data (API adapter, sets, factions/colors, rarities, playset/foil rules, deck rules, CSV + decklist formats, card-text renderer) lives in `src/games/<game>.js` (+ a leaf `<game>Rules.js` for card-only rules). Pages read the active game via `useGame()`; card-only helpers in `src/utils/` call the rules in `src/games/rules.js`. The localStorage keys come from `src/games/storage.js` — never rename the `riftbound-*` keys.


## Website, sync and team

One codebase ships two ways:
- **Full app website** (`npm run dev:site` / `build:site` → `dist-site/`, Cloudflare Pages): the whole app behind Discord sign-in.
- **Standalone deck builder** (`npm run dev:web` / `build:web` → `dist-web/`, GitHub Pages at `/deckbuilder/`): no sign-in.

The **desktop app** (Electron, `electron/`) is retired: it's no longer built, released or tested, and new work doesn't need to support it. Its code and v1.35.0 (the last release) are still there, so don't remove the sync-file code or the `window.__electron__` checks as a side effect of other work.

`window.__electron__` tells desktop from browser. The published sites can't fetch Riot's gallery or tcgcsv directly, so they read a daily JSON snapshot from `data/` (written by `scripts/build-web-data.mjs`, read by `src/web/siteData.js`). Both sites deploy on every push to master (`.github/workflows/pages.yml`).

Sync (`src/sync/`): `SyncContext.jsx` runs the same last-change-wins logic against either a sync file (desktop) or Supabase (website, `cloud.js`); keep the two backends' API shape the same. The synced data is every key in `storageKeys()` (see `snapshot.js`); per-device settings and tokens stay out of it.

Decklist links (`utils/shareLink.js`) carry the whole deck in the URL and open on the team website at `/deck?d=…`, outside the sign-in (`web/DeckLinkPage.jsx`). `functions/deck.js`, a Cloudflare Pages function, adds the Discord preview (`utils/deckEmbed.js`) from `data/embed.json`. Old `#deck=` links and build trees still open in the standalone builder.

Team (`src/social/`): members of one Discord server see who has a card in that card's window (`CardOwners.jsx`, `utils/cardOwners.js`; the desktop app shows sync-folder friends the same way), plus a Team section: Members (`FriendsHome.jsx`, each opening a `MemberProfile.jsx` with swaps both ways), shared decks, Borrow (who can lend the cards a deck needs) and Wanted (everyone's looking-for lists). Their matching logic is in `utils/team.js`. A shared deck opens as a workspace (`DeckWorkspace.jsx`): comments and card suggestions live in the `deck_posts` table, and accepting one (owner only, `utils/suggestions.js`) edits the owner's own deck. A deck's other builds are shared only with its `shareBuilds` flag on. There are no trade requests; the `trade_requests` table in the schema is unused. Membership is checked by the database, not just the UI.

Tournaments (`pages/Tournaments.jsx`, in both sites) is where events are started and looked back on. An event is stored on its deck (`deck.events`, `activeEventId`, and matches with its `eventId`), so change events only through `utils/events.js`. Rounds are played on the play screen, which `DeckBuilder` renders; Tournaments opens it with `openDeck: { deckId, play: true }`.

Team events on that page (`components/TeamEvents.jsx`, `social/useTeamEvents.js`, website only) are the week's PlayRiftbound events that players tagged "FF " are signed up for, then every other Nexus Night nearby. `functions/events.js`, a Cloudflare Pages function, finds them (`utils/playRiftbound.js`; `TEAM` there holds the tag, untagged teammates and the search area), checks the caller is a member, and shares one answer for 30 minutes. PlayRiftbound only answers queries named by a code that changes when Riot updates the site: `scripts/event-queries.mjs` refreshes them on every deploy (`data/event-queries.json`); run it by hand to see this week's events. Clean the answer with `cleanTeamEvents()`. An event started from one keeps its id as `teamId`. The team's Discord bot (`riftbound-team-tracker`) finds events the same way, separately.

Live matches: while an event is being played on the play screen (`components/PlayScreen.jsx`, state in `utils/playMatch.js`), `social/useLiveShare.js` sends one small row per person to `live_matches` (at most one write a second; single games outside an event are never sent, and a member can hide theirs). `LiveMatches.jsx` shows them on Members and in profiles. `SocialContext` polls every 5 s only while Members is open and someone is live, otherwise 20 s (Members open) or 60 s. Rows older than 3 hours are hidden by the database.
- `supabase/schema.sql` is the source of truth for tables and row-level security. It's applied by hand in the Supabase SQL Editor, so keep it safe to re-run, and say so when a change needs it run.
- `user_data` is readable only by its owner; teammates see only the trimmed copy in `shared_data` (`sharedCopy()`). Treat teammates' data as untrusted: clean it with `cleanShared()`.
- Only the publishable Supabase key belongs in the code, never the service_role key.
- Stay within the free plan: check `saved_at` before downloading a snapshot, and keep polling light.
