# Riftbound Collection Manager

Website for tracking your Riftbound TCG collection — prices, playsets, foils, deck checking, set entry wizard, and Discord-ready exports.

- **Full app** — the whole collection manager, for members of our Discord server (sign in with Discord)
- **[Deck Builder](https://nappey.github.io/riftbound-collection-manager/deckbuilder/)** — open to everyone, no sign-in

## The desktop app is retired

There are no new desktop releases. Installed copies and [v1.35.0](../../releases), the last one, aren't updated any more. To move your data to the website:

1. In the desktop app: ⚙ Settings → **Download backup**.
2. On the website: ⚙ Settings → **Restore from file…** → pick that file. This replaces what's on the website with the backup.

## Features

- **Collection tracking** — track normal and foil copies per card, grouped by set
- **Playset detection** — automatically shows "1 playset", "1 playset +1", etc.
- **Live pricing** — market prices from TCGPlayer via tcgcsv.com
- **Rares/Showcase/Alt Art** handled as foil-only (no non-foil versions)
- **Set Entry Wizard** — step through cards domain-by-domain to log your collection
- **Deck builder** — build trees, card and price stats, matchup records, a full-screen match scorer, siding plans and a shared buy list for several decks. Also on the web, where it works offline: https://nappey.github.io/riftbound-collection-manager/deckbuilder/
- **Deck Check** — paste a deck list and see what you're missing
- **Export** — Discord-ready code blocks or Markdown, filtered by set and content type
- **CSV Import/Export** — round-trips with Piltover Archive export format
- **Sync between devices** — sign in with Discord and your collection, decks, trade lists and Merchant stay in sync automatically
- **Team** — see what teammates can swap or lend, what everyone is looking for, and work on shared decks together

## Development

```bash
npm install              # install dependencies
npm run dev              # the whole app, local → http://localhost:5173
npm run dev:site         # the full website
npm run dev:web          # the standalone deck builder
npm test                 # tests
```

Every push to `master` publishes both sites.

# How to use

## Main Collection Tab
<img width="1397" height="836" alt="image" src="https://github.com/user-attachments/assets/a9a1a464-bac0-4cd5-b503-ac5955d07799" />

Click checkbox for playset, otherwise add cards by hitting +

## Set Entry Wizard
Will go through whichever set you select and domain and go through the cards in an ascending order for energy cost.
<img width="1416" height="793" alt="image" src="https://github.com/user-attachments/assets/af1e959f-9dbd-45e6-b2d3-3b6fcb4cacbb" />

## Deck Check
Paste deck list in text form 

<img width="1402" height="880" alt="image" src="https://github.com/user-attachments/assets/684ebfa9-225b-4b0d-88be-2fea7ef53970" />

##  Export

If you want to share with friends what foils you have you can create an export for different sets and what cards you want to export

<img width="1400" height="831" alt="image" src="https://github.com/user-attachments/assets/a5f70b47-f008-47cc-80e2-589330458784" />

## Exporting your database
- Exports as csv I would do this when you finish entering your collection. IF your data ever disappears you can reimport it.
