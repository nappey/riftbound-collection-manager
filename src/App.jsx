import CardImg from './components/CardImg';
import { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import SetSection from './components/SetSection';
import RuneBox from './components/RuneBox';
import PromoBox from './components/PromoBox';
import PrintingsList from './components/PrintingsList';
import { indexPrintings, printingLabel, printingsOf, promosByCard } from './utils/printings';
import FilterBar from './components/FilterBar';
import SortControl from './components/SortControl';
import Rail from './components/Rail';
import CardModal from './components/CardModal';
import UpdateToast from './components/UpdateToast';
import FollowToasts from './social/FollowToasts';
import SetPicker from './components/SetPicker';
import Decks from './pages/Decks';
import Export from './pages/Export';
import SetEntry from './pages/SetEntry';
import TradeBinder from './pages/TradeBinder';
import Shopping from './pages/Shopping';
import Stats from './pages/Stats';
import TravelingMerchant from './pages/TravelingMerchant';
import Settings from './pages/Settings';
import Friends from './pages/Friends';
import FriendsHome from './social/FriendsHome';
import SharedDecks from './social/SharedDecks';
import BorrowPage from './social/BorrowPage';
import WantedPage from './social/WantedPage';
import AuthGate from './social/AuthGate';
import Tournaments from './pages/Tournaments';
import { runningEvent, sharedResults } from './utils/events';
import DeckLinkPage from './web/DeckLinkPage';
import { forgetKeptDeck, isDeckLink, keptDeck } from './web/linkedDeck';
import { cloudApi, sharedDecks } from './sync/cloud';
import ThemeBackdrop from './components/ThemeBackdrop';
import SlidingTabs from './components/SlidingTabs';
import NavIcon from './components/NavIcon';
import { useIsMobile } from './hooks/useIsMobile';
import { SyncProvider, useSync } from './sync/SyncContext';
import { DiscordProvider, useDiscord } from './discord/DiscordContext';
import { SocialProvider, useSocial } from './social/SocialContext';
import TeamHome from './social/TeamHome';
import { useLiveShare } from './social/useLiveShare';
import { DEFAULT_GAME, getGame } from './games';
import { GameContext } from './games/GameContext';
import { storageKeys, DATA_CHANGED_EVENT } from './games/storage';
import { usePriceAlerts } from './hooks/usePriceAlerts';
import CommandPalette from './components/CommandPalette';
import { getCached, setCached, loadStoredCards, storeCards, clearAllCached } from './games/cardCache';
import MerchantBtn from './components/MerchantBtn';
import { completePrices, fmt$, inPriceRange, priceRangeLabel, shownPrice } from './utils/analysis';
import { remapKeys, remapDecks, remapMerchant } from './utils/remapIds';
import { loadCustomArt, saveCustomArt, deleteCustomArt, imageFileToDataUrl, applyCustomArt } from './utils/customArt';
import { uniqueById } from './utils/dedupeCards';
import { cardOwners } from './utils/cardOwners';
import { arrange } from './utils/deckBuilds';
import { withBuildLoaded } from './utils/suggestions';
import logoUrl from './assets/logo.png';
import { IS_SITE, loadSiteCards, loadSitePrices } from './web/siteData';
import './App.css';
import './pages.css';
import { searcher } from './utils/search';
import { scrollToTop, setPlace, useKeepScroll, usePlace } from './hooks/usePlace';

const IS_ELECTRON = typeof window !== 'undefined' && window.__electron__?.isElectron;
// tcgcsv (prices) is hit directly in Electron,
// which injects CORS headers; the browser dev build goes through Vite proxies.
const tcgcsvBaseFor = (category) => IS_ELECTRON
  ? `https://tcgcsv.com/tcgplayer/${category}`
  : `/tcgcsv/tcgplayer/${category}`;
// Riot's card gallery — Riftbound's main card source (promos come from riftcodex).
const RIOT_BASE = IS_ELECTRON ? 'https://playriftbound.com' : '/riot';

// Cards and prices: live sources in the desktop app and local dev; the daily
// snapshot published next to the page on the website (see web/siteData.js).
const loadCardsFor = (game, tcgcsvBase, onProgress) => (IS_SITE
  ? loadSiteCards(onProgress)
  : game.api.loadCards({ isElectron: IS_ELECTRON, tcgcsvBase, riotBase: RIOT_BASE }, onProgress));
const loadPricesFor = (game, tcgcsvBase) => (IS_SITE ? loadSitePrices() : game.prices.load(tcgcsvBase));

function applyFilters(cards, filters, collection) {
  const search = searcher(filters.search);
  return cards.filter((card) => {
    if (search && !search(card.name, ...(card.tags ?? []))) return false;
    if (filters.type && card.classification?.type !== filters.type) return false;
    if (filters.rarity && card.classification?.rarity?.toLowerCase() !== filters.rarity.toLowerCase()) return false;
    if (filters.domain) {
      const domains = (card.classification?.domain ?? []).map((d) => d.toLowerCase());
      if (!domains.includes(filters.domain.toLowerCase())) return false;
    }
    if (filters.status !== 'all') {
      const count = collection[card.id] ?? 0;
      if (filters.status === 'owned' && count === 0) return false;
      if (filters.status === 'missing' && count > 0) return false;
      if (filters.status === 'playset' && count < 3) return false;
      if (filters.status === 'incomplete' && (count === 0 || count >= 3)) return false;
    }
    return true;
  });
}

function applySort(cards, sort, collection, rarityOrder, prices) {
  if (sort.field === 'price') {
    const priced = new Map(cards.map((c) => [c, shownPrice(c, prices)]));
    const flip = sort.dir === 'asc' ? 1 : -1;
    return [...cards].sort((a, b) => {
      const x = priced.get(a), y = priced.get(b);
      if (x == null || y == null) return (x == null) - (y == null); // unpriced last either way
      return (x - y) * flip;
    });
  }
  return [...cards].sort((a, b) => {
    let cmp;
    switch (sort.field) {
      case 'name':
        cmp = a.name.localeCompare(b.name);
        break;
      case 'rarity':
        cmp = (rarityOrder[a.classification?.rarity?.toLowerCase()] ?? 0) -
              (rarityOrder[b.classification?.rarity?.toLowerCase()] ?? 0);
        break;
      case 'energy':
        cmp = (a.attributes?.energy ?? 99) - (b.attributes?.energy ?? 99);
        break;
      case 'count':
        cmp = (collection[b.id] ?? 0) - (collection[a.id] ?? 0);
        break;
      default:
        cmp = (a.collector_number ?? 0) - (b.collector_number ?? 0);
    }
    return sort.dir === 'asc' ? cmp : -cmp;
  });
}

function groupBySet(cards, game) {
  const grouped = cards.reduce((acc, card) => {
    const setId = card.set?.set_id ?? 'UNKNOWN';
    if (!acc[setId]) {
      acc[setId] = {
        label: game.setLabels[setId] ?? card.set?.label ?? setId,
        promo: game.promoSets.has(setId),
        cards: [],
      };
    }
    acc[setId].cards.push(card);
    return acc;
  }, {});
  // Present sets in the game's canonical order, unknown sets after.
  const order = game.setOrder;
  const ids = Object.keys(grouped).sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    return (ia === -1 ? order.length : ia) - (ib === -1 ? order.length : ib);
  });
  return Object.fromEntries(ids.map(id => [id, grouped[id]]));
}

function totalCollectionValue(cards, collection, foilCollection, prices) {
  return cards.reduce((sum, card) => {
    const p = prices[card.tcgplayer_id] ?? {};
    return sum + (collection[card.id] ?? 0) * (p.normal?.market ?? 0)
               + (foilCollection[card.id] ?? 0) * (p.foil?.market ?? p.normal?.market ?? 0);
  }, 0);
}

const DEFAULT_FILTERS = { search: '', type: '', rarity: '', domain: '', status: 'all', priceMin: '', priceMax: '' };
const DEFAULT_SORT = { field: 'collector_number', dir: 'asc' };
const ALL_SETS = 'all'; // set-picker id for every set in one grid

// SVG icons
const SearchIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>
  </svg>
);


const FilterIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 5h18M6 12h12M10 19h4" />
  </svg>
);

// Pages, grouped. The desktop sidebar lists them all; phones show the groups in
// a bottom bar, with the open group's pages as tabs above the content.
// On the website the Discord server's members get a Team section (who has a card
// is in the card's own window); the desktop app keeps its sync-folder Friends
// page under Trade.
const CLOUD = !!cloudApi;
const NAV = [
  ...(CLOUD ? [{ id: 'home', label: 'Friendly Fire', short: 'Home', pages: [['home', 'Home']] }] : []),
  { id: 'collection', label: 'Collection', short: 'Cards', pages: [['collection', 'Cards'], ['entry', 'Set Entry'], ['shopping', 'Shopping'], ['stats', 'Stats'], ['export', 'Export']] },
  { id: 'decks', label: 'Decks', pages: [['decks', 'My Decks'], ['deckcheck', 'Deck Check']] },
  { id: 'tournaments', label: 'Play', short: 'Events', pages: [['tournaments', 'Tournaments']] },
  CLOUD
    ? { id: 'trade', label: 'Trade', pages: [['trade', 'Binder'], ['merchant', 'Merchant']] }
    : { id: 'trade', label: 'Trade', pages: [['trade', 'Binder'], ['friends', 'Friends'], ['merchant', 'Merchant']] },
  ...(CLOUD ? [{ id: 'friends', label: 'Team', pages: [['friends-home', 'Members'], ['friends-decks', 'Shared Decks'], ['friends-borrow', 'Borrow'], ['friends-wanted', 'Wanted']] }] : []),
];
const SETTINGS_NAV = { id: 'settings', label: 'Settings', pages: [['settings', 'Settings']] };
const RAIL_KEY = 'card-manager-rail'; // sidebar width, per device
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const navGroupOf = (page) => NAV.find(g => g.pages.some(([id]) => id === page)) ?? null;
const GridIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
    <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
  </svg>
);
const RowsIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
  </svg>
);

function ListRow({ card, count, foilCount, price, pricesLoading, onAdjust, onAdjustFoil, onConsign, onOpenModal }) {
  const imgSrc = card.media?.image_url ?? null;
  const domain = (card.classification?.domain?.[0] ?? '').toLowerCase();
  const normalPrice = price?.normal?.market;
  const total = count + foilCount;
  let status = total >= 3 ? 'playset' : total > 0 ? 'incomplete' : 'missing';

  return (
    <div className={`list-row s-${status}`}>
      <span className="list-num">#{card.collector_label ?? card.collector_number}</span>
      <div className="list-thumb">
        {imgSrc ? <CardImg src={imgSrc} alt="" w={120} onClick={() => onOpenModal(card)} /> : null}
      </div>
      <button className="list-name" onClick={() => onOpenModal(card)} title="View details">
        {card.name}
        <span className="list-id">{printingLabel(card)}</span>
      </button>
      <div className="list-meta">
        <span>{card.classification?.type}</span>
        <span style={{color: `var(--d-${domain})`, textTransform: 'capitalize'}}>{domain}</span>
      </div>
      <span className="list-price">{pricesLoading ? '…' : normalPrice ? `$${normalPrice.toFixed(2)}` : '—'}</span>
      <div className="list-counts">
        <div className="stepper">
          <button onClick={() => onAdjust(card.id, -1)} disabled={count === 0} aria-label={`Remove one normal copy of ${card.name}`}>−</button>
          <span className="val">{count}</span>
          <button onClick={() => onAdjust(card.id, 1)} aria-label={`Add one normal copy of ${card.name}`}>+</button>
        </div>
        <div className="stepper foil">
          <button onClick={() => onAdjustFoil(card.id, -1)} disabled={foilCount === 0} aria-label={`Remove one foil copy of ${card.name}`}>−</button>
          <span className="val">{foilCount}</span>
          <button onClick={() => onAdjustFoil(card.id, 1)} aria-label={`Add one foil copy of ${card.name}`}>+</button>
        </div>
        <MerchantBtn count={count} foilCount={foilCount} onConsign={(foil) => onConsign?.(card.id, foil)} />
      </div>
    </div>
  );
}

const game = getGame(DEFAULT_GAME);

export default function App() {
  if (isDeckLink()) return <DeckLinkPage />; // a decklist link: open to anyone, no sign-in
  return (
    <SyncProvider>
      <SocialProvider>
      <DiscordProvider>
        <ThemeBackdrop />
        <GameContext.Provider value={game}>
          {/* Website: sign in with Discord (server members only) before the app. */}
          <AuthGate>
            <SyncedGameApp game={game} />
          </AuthGate>
        </GameContext.Provider>
      </DiscordProvider>
      </SocialProvider>
    </SyncProvider>
  );
}

// When sync loads another device's data into localStorage, dataVersion bumps
// and the whole UI remounts, so every piece of state re-reads its saved value.
function SyncedGameApp({ game }) {
  const { dataVersion } = useSync();
  return <GameApp key={`${game.id}-${dataVersion}`} game={game} />;
}

// Read one saved field; `migrate` re-keys it through the game's legacy id map.
function loadSaved(key, fallback, migrate) {
  try {
    const value = JSON.parse(localStorage.getItem(key)) || fallback;
    return migrate(value);
  } catch { return fallback; }
}
const NO_REMAP = new Map();

function GameApp({ game }) {
  const K = storageKeys(game.id);
  const TCGCSV_BASE = tcgcsvBaseFor(game.prices.tcgcsvCategory);
  // Cards/prices already loaded this session (a remount after a sync) seed
  // state directly so the UI is instant and no refetch runs.
  const cached = getCached(game.id);
  const [loadedCards, setAllCards] = useState(() => cached?.cards ?? []);
  // Your own art for cards without any (Rune Box / card details → Upload art),
  // swapped into the cards themselves so every view and export picks it up.
  const [customArt, setCustomArt] = useState({});
  useEffect(() => { loadCustomArt().then(setCustomArt); }, []);
  // uniqueById also covers card lists cached before the loader dropped duplicates.
  const allCards = useMemo(() => applyCustomArt(uniqueById(loadedCards), customArt), [loadedCards, customArt]);
  const [progress, setProgress] = useState(null); // { done, total } while cards load
  const [prices, setPrices] = useState(() => cached?.prices ?? {}); // already completed when cached
  const [pricesLoading, setPricesLoading] = useState(() => !cached?.prices);
  const priceAlerts = usePriceAlerts(game.id, allCards, prices, pricesLoading);
  // Saved data written under a game's old card ids (Riftbound: riftcodex ids
  // from before the switch to Riot's gallery) is re-keyed as it's read; the
  // save effects below then persist the new keys.
  const idMap = game.idRemap ?? NO_REMAP;
  const byKeys = (v) => remapKeys(v, idMap);
  const [collection, setCollection] = useState(() => loadSaved(K.collection, {}, byKeys));
  const [foilCollection, setFoilCollection] = useState(() => loadSaved(K.foil, {}, byKeys));
  const [lookingFor, setLookingFor] = useState(() => loadSaved(K.lf, {}, byKeys));
  const [upForTrade, setUpForTrade] = useState(() => loadSaved(K.uft, {}, byKeys));
  const [decks, setDecks] = useState(() => loadSaved(K.decks, [], (v) => remapDecks(v, idMap)));
  const [merchant, setMerchant] = useState(() => loadSaved(K.merchant, [], (v) => remapMerchant(v, idMap)));
  const [vendorName, setVendorName] = useState(() => {
    try { return localStorage.getItem(K.vendor) || ''; }
    catch { return ''; }
  });
  const [filters, setFilters] = usePlace('filters', DEFAULT_FILTERS);
  const [sort, setSort] = usePlace('sort', DEFAULT_SORT);
  const [modalCard, setModalCard] = useState(null);
  const uploadArt = useCallback(async (card, file) => {
    const url = await imageFileToDataUrl(file);
    await saveCustomArt(card.id, url);
    setCustomArt((m) => ({ ...m, [card.id]: url }));
    // The open card-details window holds its own copy of the card.
    setModalCard((c) => (c?.id === card.id ? { ...c, media: { ...c.media, image_url: url }, _customArt: true } : c));
  }, []);
  const removeArt = useCallback(async (card) => {
    await deleteCustomArt(card.id);
    setCustomArt((m) => { const next = { ...m }; delete next[card.id]; return next; });
    setModalCard((c) => (c?.id === card.id ? loadedCards.find((x) => x.id === card.id) ?? c : c));
  }, [loadedCards]);
  const [tab, setTabState] = usePlace('page', CLOUD ? 'home' : 'collection', (p) => p === 'settings' || !!navGroupOf(p));
  // Last page visited in each group, so clicking a group tab returns there.
  const [lastPage, setLastPage] = usePlace('last-pages', {});
  const setTab = useCallback((page) => {
    scrollToTop();
    setTabState(page);
    const g = navGroupOf(page);
    if (g) setLastPage(lp => (lp[g.id] === page ? lp : { ...lp, [g.id]: page }));
  }, [setTabState, setLastPage]);
  const activeGroup = navGroupOf(tab);
  // Signal to the deck builder to create + open a new deck seeded with a Legend.
  const [newDeckLegend, setNewDeckLegend] = useState(null);
  const startDeckWithLegend = useCallback((card) => {
    setNewDeckLegend(card);
    setModalCard(null);
    setTab('decks');
  }, [setTab]);
  const consumeNewDeckLegend = useCallback(() => setNewDeckLegend(null), []);
  // Signal to the deck builder to open a deck (and optionally load a build).
  const [openDeckReq, setOpenDeckReq] = useState(null);
  const consumeOpenDeck = useCallback(() => setOpenDeckReq(null), []);
  const openDeckPage = useCallback((req) => { setOpenDeckReq(req); setTab('decks'); }, [setTab]);
  // Tournaments, with a deck already chosen for the next event.
  const openEvents = useCallback((deckId) => { if (deckId) setPlace('event-deck', deckId); setTab('tournaments'); }, [setTab]);
  // A deck saved from a link page, opened as a new deck.
  const [linkedDeck, setLinkedDeck] = useState(keptDeck);
  const consumeLinkedDeck = useCallback(() => { forgetKeptDeck(); setLinkedDeck(null); }, []);
  const social = useSocial();
  const liveShare = useLiveShare(!!social?.enabled);

  // Ctrl+K / ⌘K: jump to a page, deck, build or card.
  const [paletteOpen, setPaletteOpen] = useState(false);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(o => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [activeSetId, setActiveSetId] = usePlace('set', null);
  const [view, setView] = usePlace('view', 'grid');
  // Phones: filters live in a bottom sheet, stats in a strip above the cards.
  const isMobile = useIsMobile();
  const [railCollapsed, setRailCollapsed] = useState(() => {
    try { const v = localStorage.getItem(RAIL_KEY); if (v) return v === 'collapsed'; } catch { /* storage blocked */ }
    return window.innerWidth < 1000;
  });
  const [deckOpen, setDeckOpen] = useState(false); // a deck is open in the builder
  // The deck editor needs the width, so the sidebar starts narrow there.
  const [railOpenInDeck, setRailOpenInDeck] = useState(false);
  const editingDeck = tab === 'decks' && deckOpen;
  const railNarrow = editingDeck ? !railOpenInDeck : railCollapsed;
  const toggleRail = () => {
    if (editingDeck) { setRailOpenInDeck((o) => !o); return; }
    const next = !railCollapsed;
    setRailCollapsed(next);
    try { localStorage.setItem(RAIL_KEY, next ? 'collapsed' : 'open'); } catch { /* storage blocked */ }
  };
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [loading, setLoading] = useState(() => !cached?.cards);
  useKeepScroll(!loading);
  const [error, setError] = useState(null);
  // Discord bot link: gets the Riftbound card list and edit notifications.
  const { noteLocalEdit, setRiftboundCards } = useDiscord();

  useEffect(() => {
    const have = getCached(game.id);
    if (!have?.cards) {
      // Show the last card list saved on disk right away (if any) while the
      // fresh one loads; the network copy replaces it when it arrives.
      let fresh = false;
      let shownStored = false;
      loadStoredCards(game.id).then((stored) => {
        // A card list cached under old ids wouldn't match the re-keyed data.
        if (!stored || fresh || stored.some((c) => idMap.has(c.id))) return;
        shownStored = true;
        setAllCards(stored);
        setLoading(false);
      });
      loadCardsFor(game, TCGCSV_BASE, (done, total) => setProgress({ done, total }))
        .then((cards) => {
          fresh = true;
          setCached(game.id, { cards });
          storeCards(game.id, cards);
          if (game.id === 'riftbound') setRiftboundCards(cards);
          setAllCards(cards);
          setLoading(false);
        })
        .catch((err) => {
          if (shownStored) return; // keep the saved cards rather than erroring
          setError(err.message);
          setLoading(false);
        });
    }
    if (!have?.prices) {
      loadPricesFor(game, TCGCSV_BASE)
        .then((raw) => { const map = completePrices(raw); setCached(game.id, { prices: map }); setPrices(map); setPricesLoading(false); })
        .catch(() => setPricesLoading(false));
    }
  }, [game, TCGCSV_BASE, idMap, setRiftboundCards]);

  // Settings → Card library: fetch a fresh card list + prices. The current
  // cards stay on screen until the new ones arrive, so a failed reload leaves
  // the app usable. `clearCache` first drops every game's saved card list.
  const reloadCards = useCallback(async ({ clearCache = false, onProgress } = {}) => {
    if (clearCache) await clearAllCached();
    const cards = await loadCardsFor(game, TCGCSV_BASE, onProgress);
    setCached(game.id, { cards });
    storeCards(game.id, cards);
    if (game.id === 'riftbound') setRiftboundCards(cards);
    setAllCards(cards);
    setPricesLoading(true);
    loadPricesFor(game, TCGCSV_BASE)
      .then((raw) => { const map = completePrices(raw); setCached(game.id, { prices: map }); setPrices(map); })
      .catch(() => { /* keep the old prices */ })
      .finally(() => setPricesLoading(false));
    return cards.length;
  }, [game, TCGCSV_BASE, setRiftboundCards]);

  // K is fixed for the lifetime of a GameApp mount (the shell remounts on sync).
  useEffect(() => { localStorage.setItem(K.collection, JSON.stringify(collection)); }, [K.collection, collection]);
  useEffect(() => { localStorage.setItem(K.foil, JSON.stringify(foilCollection)); }, [K.foil, foilCollection]);
  useEffect(() => { localStorage.setItem(K.lf, JSON.stringify(lookingFor)); }, [K.lf, lookingFor]);
  useEffect(() => { localStorage.setItem(K.uft, JSON.stringify(upForTrade)); }, [K.uft, upForTrade]);
  useEffect(() => { localStorage.setItem(K.decks, JSON.stringify(decks)); }, [K.decks, decks]);
  useEffect(() => { localStorage.setItem(K.merchant, JSON.stringify(merchant)); }, [K.merchant, merchant]);
  useEffect(() => { localStorage.setItem(K.vendor, vendorName); }, [K.vendor, vendorName]);

  // Mirror edits to the sync file (no-op when sync is off). Skips the mount,
  // which is just the saved data being read back.
  const { scheduleSave, setCsvWriter, friends, available: syncOn, status: syncStatus, pendingChoice, user: syncUser, lastSyncAt } = useSync();
  // Promos fold into the tile of the card they reprint.
  const promoMap = useMemo(() => promosByCard(allCards, game.promoFoldSets), [allCards, game]);

  // Every printing of the card open in the window, regular ones first.
  const printingIndex = useMemo(() => indexPrintings(allCards), [allCards]);

  // Who else has a card (teammates, or friends sharing the sync folder), for
  // its window. Their data may still be saved under legacy card ids.
  const people = useMemo(() => friends.map((f) => {
    const g = f.games?.[game.id] ?? {};
    const re = (v) => remapKeys(v ?? {}, idMap);
    return { id: f.id, name: f.name, avatar: f.avatar, collection: re(g.collection), foil: re(g.foil), lf: re(g.lf), uft: re(g.uft) };
  }), [friends, game.id, idMap]);
  // You, in the same shape as a teammate, for the Team pages. Read from this
  // device, so a deck shows up there as soon as you share it.
  const me = useMemo(() => (syncUser ? {
    id: syncUser.id, name: syncUser.name || 'You', avatar: syncUser.avatar, savedAt: lastSyncAt,
    games: { [game.id]: { collection, foil: foilCollection, decks: sharedDecks(decks), results: sharedResults(decks) } },
  } : null), [syncUser, lastSyncAt, game.id, collection, foilCollection, decks]);
  // You next to the teammates in `people`, for swaps, borrowing and the wanted board.
  const myPerson = useMemo(() => (syncUser ? {
    id: syncUser.id, name: syncUser.name || 'You', avatar: syncUser.avatar,
    collection, foil: foilCollection, lf: lookingFor, uft: upForTrade,
  } : null), [syncUser, collection, foilCollection, lookingFor, upForTrade]);
  const teamCardById = useMemo(() => new Map(allCards.map((c) => [c.id, c])), [allCards]);
  const teamPrintings = useCallback((card) => printingsOf(card, printingIndex, promoMap), [printingIndex, promoMap]);
  const openMember = useCallback((id) => { setPlace('team-member', id); setTab('friends-home'); }, [setTab]);
  const openSharedDeck = useCallback((ownerId, deckId) => { setPlace('shared-deck', `${ownerId}/${deckId}`); setTab('friends-decks'); }, [setTab]);
  const openWanted = useCallback((filter) => { setPlace('wanted-filter', filter); setTab('friends-wanted'); }, [setTab]);
  const ownersOf = useCallback(
    (card) => (people.length ? cardOwners(people, printingsOf(card, printingIndex, promoMap)) : null),
    [people, printingIndex, promoMap],
  );
  const modalOwners = useMemo(() => (modalCard ? ownersOf(modalCard) : null), [modalCard, ownersOf]);
  // The deck builder opens its own card window, with buttons to add the card.
  const deckCardProps = (card) => ({
    price: prices[card.tcgplayer_id] ?? null, pricesLoading,
    owners: ownersOf(card), onUploadArt: uploadArt, onRemoveArt: removeArt,
  });

  // Hook-managed keys (opponent notes, price alerts, set goals) save themselves
  // and announce it — mirror those to sync too.
  useEffect(() => {
    const onData = (e) => { if (e.detail?.source !== 'sync') scheduleSave(); };
    window.addEventListener(DATA_CHANGED_EVENT, onData);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, onData);
  }, [scheduleSave]);

  const paletteItems = useMemo(() => {
    const out = NAV.flatMap(g => g.pages.map(([id, label]) => ({
      id: `page-${id}`, kind: 'page', label, sub: g.pages.length > 1 ? g.label : '', run: () => setTab(id),
    })));
    out.push({ id: 'page-settings', kind: 'page', label: 'Settings', sub: 'Backup, sync, appearance', run: () => setTab('settings') });
    for (const d of decks) {
      out.push({ id: `deck-${d.id}`, kind: 'deck', label: d.name || 'Untitled deck', run: () => { setOpenDeckReq({ deckId: d.id }); setTab('decks'); } });
      for (const n of d.builds?.nodes ?? []) {
        if (n.kind === 'note') continue;
        out.push({
          id: `build-${d.id}-${n.id}`, kind: 'build', label: n.name || 'Untitled', sub: d.name,
          run: () => { setOpenDeckReq({ deckId: d.id, buildId: n.id }); setTab('decks'); },
        });
      }
    }
    return out;
  }, [decks, setTab]);

  const syncMounted = useRef(false);
  useEffect(() => {
    if (!syncMounted.current) { syncMounted.current = true; return; }
    scheduleSave();
  }, [scheduleSave, collection, foilCollection, lookingFor, upForTrade, decks, merchant, vendorName]);

  // Discord bot link: Riftbound counts / trade-list edits trigger a (debounced)
  // push. Same mount skip as above. Decks and the Merchant aren't sent.
  const discordMounted = useRef(false);
  useEffect(() => {
    if (!discordMounted.current) { discordMounted.current = true; return; }
    if (game.id === 'riftbound') noteLocalEdit();
  }, [noteLocalEdit, game.id, collection, foilCollection, lookingFor, upForTrade]);
  useEffect(() => {
    setCsvWriter(allCards.length
      ? () => window.__electron__?.sync?.writeCsv(game.id, game.csv.generate(allCards, collection, foilCollection))
      : null);
  }, [setCsvWriter, game, allCards, collection, foilCollection]);

  function adjust(cardId, delta) {
    setCollection((prev) => {
      const next = { ...prev };
      const val = (next[cardId] ?? 0) + delta;
      if (val <= 0) { delete next[cardId]; } else { next[cardId] = val; }
      return next;
    });
  }

  function adjustFoil(cardId, delta) {
    setFoilCollection((prev) => {
      const next = { ...prev };
      const val = (next[cardId] ?? 0) + delta;
      if (val <= 0) { delete next[cardId]; } else { next[cardId] = val; }
      return next;
    });
  }

  // A teammate's shared deck → a new deck of your own, opened in the builder on
  // the build you were looking at. Builds come without notes or graph positions.
  function copyFriendDeck({ deck: theirs, owner }, buildId = null) {
    const deck = withBuildLoaded(theirs, buildId);
    const id = `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const { shared: _s, sharedAt: _sa, ...rest } = deck; // eslint-disable-line no-unused-vars
    const builds = deck.builds && { ...deck.builds, nodes: arrange(deck.builds.nodes.map((n) => ({ ...n, notes: '', x: 0, y: 0 }))) };
    const copy = {
      ...rest, builds: builds ?? null, id, name: `${deck.name || 'Untitled deck'} (from ${owner.name})`, updatedAt: Date.now(),
      log: [{ ts: Date.now(), cat: 'import', text: `Copied from ${owner.name}'s shared deck` }],
    };
    setDecks((prev) => [copy, ...prev]);
    setOpenDeckReq({ deckId: id });
    setTab('decks');
  }

  function toggleLF(cardId) {
    setLookingFor(prev => {
      const next = { ...prev };
      if (next[cardId]) { delete next[cardId]; } else { next[cardId] = true; }
      return next;
    });
  }

  function toggleUFT(cardId) {
    setUpForTrade(prev => {
      const next = { ...prev };
      if (next[cardId]) { delete next[cardId]; } else { next[cardId] = true; }
      return next;
    });
  }

  // Hand one copy (normal or foil) to the Traveling Merchant: it leaves the
  // collection count and joins (or bumps) the matching consignment entry.
  const consign = useCallback((cardId, foil) => {
    (foil ? adjustFoil : adjust)(cardId, -1);
    setMerchant(prev => {
      const i = prev.findIndex(e => e.cardId === cardId && e.foil === foil);
      if (i >= 0) {
        const next = [...prev];
        next[i] = { ...next[i], qty: next[i].qty + 1 };
        return next;
      }
      const id = `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      return [...prev, { id, cardId, foil, qty: 1, askPrice: null, ts: Date.now(), sold: [] }];
    });
  }, []);

  function handleImport({ updates, foilUpdates }) {
    setCollection((prev) => ({ ...prev, ...updates }));
    setFoilCollection((prev) => ({ ...prev, ...foilUpdates }));
  }

  const allRuneCards = useMemo(
    () => allCards.filter(c => c.classification?.type === 'Rune'),
    [allCards]
  );

  // Everything from a promo set — runes included (Gift of the Rift is all
  // runes), though they also stay in the Rune Box.
  const allPromoCards = useMemo(
    () => allCards.filter(c => game.promoFoldSets.has(c.set?.set_id)),
    [allCards, game]
  );

  // The price filter waits for prices; until then it would hide everything.
  const priceOk = useCallback(
    (c) => pricesLoading || inPriceRange(shownPrice(c, prices), filters.priceMin, filters.priceMax),
    [prices, pricesLoading, filters.priceMin, filters.priceMax],
  );

  // Sets stay listed even when the filters empty them, so the picked set never
  // changes by itself. Searching is different: it jumps to a set with a match.
  const cardsBySet = useMemo(() => {
    const own = allCards.filter(c => c.classification?.type !== 'Rune' && !game.promoFoldSets.has(c.set?.set_id));
    const shown = applySort(applyFilters(own, filters, collection).filter(priceOk), sort, collection, game.rarityOrder, prices);
    const sets = groupBySet(own, game);
    const hits = groupBySet(shown, game);
    if (filters.search.trim()) return hits;
    return Object.fromEntries(Object.entries(sets).map(([id, s]) => [id, { ...s, cards: hits[id]?.cards ?? [] }]));
  }, [allCards, filters, sort, collection, game, prices, priceOk]);

  // The Rune Box and Promos follow the price filter too.
  const shownRunes = useMemo(() => allRuneCards.filter(priceOk), [allRuneCards, priceOk]);
  const shownPromos = useMemo(() => allPromoCards.filter(priceOk), [allPromoCards, priceOk]);

  // Stats for all non-promo, non-rune cards
  const globalStats = useMemo(() => {
    const nonFolded = allCards.filter(c =>
      c.classification?.type !== 'Rune' && !game.promoFoldSets.has(c.set?.set_id)
    );
    const ownedCount = nonFolded.filter(c => (collection[c.id] ?? 0) > 0).length;
    const playsetCount = nonFolded.filter(c => (collection[c.id] ?? 0) >= 3).length;
    const totalValue = !pricesLoading ? totalCollectionValue(allCards, collection, foilCollection, prices) : null;
    return {
      owned: ownedCount,
      total: nonFolded.length,
      pct: nonFolded.length ? Math.round((playsetCount / nonFolded.length) * 100) : 0,
      value: totalValue,
    };
  }, [allCards, collection, foilCollection, prices, pricesLoading, game]);

  // Per-set stats for tabs
  const setTabStats = useMemo(() => {
    const m = {};
    const allNonFolded = allCards.filter(c =>
      c.classification?.type !== 'Rune' && !game.promoFoldSets.has(c.set?.set_id)
    );
    const allRunes = allCards.filter(c => c.classification?.type === 'Rune');
    // Group all non-rune cards by set
    const grouped = groupBySet(allNonFolded, game);
    for (const [sid, { cards }] of Object.entries(grouped)) {
      const owned = cards.filter(c => (collection[c.id] ?? 0) + (foilCollection[c.id] ?? 0) > 0).length;
      m[sid] = { total: cards.length, owned, pct: cards.length ? Math.round(owned / cards.length * 100) : 0 };
    }
    // Runes
    const runesOwned = allRunes.filter(c => (collection[c.id] ?? 0) + (foilCollection[c.id] ?? 0) > 0).length;
    m['runes'] = { total: allRunes.length, owned: runesOwned, pct: allRunes.length ? Math.round(runesOwned / allRunes.length * 100) : 0 };
    // Promos
    const allPromos = allCards.filter(c => game.promoFoldSets.has(c.set?.set_id));
    const promosOwned = allPromos.filter(c => (collection[c.id] ?? 0) + (foilCollection[c.id] ?? 0) > 0).length;
    m['promos'] = { total: allPromos.length, owned: promosOwned, pct: allPromos.length ? Math.round(promosOwned / allPromos.length * 100) : 0 };
    // Every set at once
    const allOwned = allNonFolded.filter(c => (collection[c.id] ?? 0) + (foilCollection[c.id] ?? 0) > 0).length;
    m[ALL_SETS] = { total: allNonFolded.length, owned: allOwned, pct: allNonFolded.length ? Math.round(allOwned / allNonFolded.length * 100) : 0 };
    return m;
  }, [allCards, collection, foilCollection, game]);

  if (loading) return (
    <div style={{display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', position: 'relative', zIndex: 1, color: 'var(--text-2)', fontFamily: 'var(--font-mono)'}}>
      Loading {game.label} cards…{progress && progress.total ? ` (${progress.done}/${progress.total})` : ''}
    </div>
  );
  if (error) return (
    <div style={{display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', position: 'relative', zIndex: 1, color: 'var(--miss)'}}>
      Failed to load: {error}
    </div>
  );

  const setIds = Object.keys(cardsBySet);
  const totalVisible = setIds.reduce((n, id) => n + cardsBySet[id].cards.length, 0);
  const currentSetId = (activeSetId === 'runes' || activeSetId === 'promos') ? activeSetId
    : activeSetId === ALL_SETS && setIds.length ? ALL_SETS
    : setIds.includes(activeSetId) ? activeSetId
    : (setIds[0] ?? null);
  const isAllSets = currentSetId === ALL_SETS;
  // Cards shown for the picked set. All sets: in set order when sorted by
  // number (else every set's #001 would sit together), otherwise one sort
  // across all of them.
  const currentCards = isAllSets
    ? (sort.field === DEFAULT_SORT.field
        ? setIds.flatMap(id => cardsBySet[id].cards)
        : applySort(setIds.flatMap(id => cardsBySet[id].cards), sort, collection, game.rarityOrder, prices))
    : cardsBySet[currentSetId]?.cards;

  // Entries for the set-picker dropdown: All sets, real sets, then Rune Box / Promos.
  const statOf = (id) => setTabStats[id] ?? { owned: 0, total: 0, pct: 0 };
  const setPickerEntries = [
    { id: ALL_SETS, label: 'All sets', kind: 'all', ...statOf(ALL_SETS) },
    ...setIds.map(sid => ({
      id: sid,
      label: cardsBySet[sid].label,
      kind: cardsBySet[sid].promo ? 'promoSet' : 'set',
      ...statOf(sid),
    })),
    ...(game.features.runeBox ? [{ id: 'runes', label: 'Rune Box', kind: 'runes', ...statOf('runes') }] : []),
    ...(game.features.promoBox ? [{ id: 'promos', label: 'Promos', kind: 'promos', ...statOf('promos') }] : []),
  ];

  const activeFilters = [
    filters.search.trim(), filters.type, filters.rarity, filters.domain,
    filters.status !== 'all', priceRangeLabel(filters.priceMin, filters.priceMax),
  ].filter(Boolean).length;

  // Set progress stats for the active set
  let setProgressStats = null;
  if (currentSetId && currentSetId !== 'runes' && currentSetId !== 'promos') {
    const allSetCards = allCards.filter(c =>
      (isAllSets || c.set?.set_id === currentSetId) &&
      c.classification?.type !== 'Rune' &&
      !game.promoFoldSets.has(c.set?.set_id)
    );
    const playsets = allSetCards.filter(c => (collection[c.id] ?? 0) + (foilCollection[c.id] ?? 0) >= 3).length;
    const partial  = allSetCards.filter(c => {
      const total = (collection[c.id] ?? 0) + (foilCollection[c.id] ?? 0);
      return total > 0 && total < 3;
    }).length;
    const missing  = allSetCards.length - playsets - partial;
    const setValue = !pricesLoading ? allSetCards.reduce((sum, card) => {
      const p = prices[card.tcgplayer_id] ?? {};
      return sum + (collection[card.id] ?? 0) * (p.normal?.market ?? 0)
                 + (foilCollection[card.id] ?? 0) * (p.foil?.market ?? p.normal?.market ?? 0);
    }, 0) : null;
    setProgressStats = {
      name: isAllSets ? 'All sets' : cardsBySet[currentSetId]?.label ?? currentSetId,
      playsets, partial, missing,
      total: allSetCards.length,
      value: setValue,
      pct: allSetCards.length ? (playsets / allSetCards.length) * 100 : 0,
      partialPct: allSetCards.length ? (partial / allSetCards.length) * 100 : 0,
    };
  }

  const statsRow = (
      <div className="stats-row">
        {globalStats.value != null && (
          <div className="stat">
            <span className="stat-label">Value</span>
            <span className="stat-value">{fmt$(globalStats.value)}</span>
          </div>
        )}
        <div className="stat">
          <span className="stat-label">Owned</span>
          <span className="stat-value">{globalStats.owned}<span className="stat-of">/{globalStats.total}</span></span>
        </div>
        <div className="stat stat--complete">
          <span className="stat-label">Complete</span>
          <span className="stat-value">{globalStats.pct}%</span>
        </div>
      </div>
  );

  const filterBar = (
    <FilterBar
      filters={filters}
      onChange={setFilters}
      menus={!isMobile}
      priceLabel={priceRangeLabel(filters.priceMin, filters.priceMax) ?? ''}
      pricesLoading={pricesLoading}
      allCards={allCards.filter(c => c.classification?.type !== 'Rune' && !game.promoFoldSets.has(c.set?.set_id))}
    />
  );

  const teamLive = social?.live.some((l) => l.userId !== social.userId);
  const badges = {
    tournaments: decks.some(runningEvent) ? 'Live' : null,
    'friends-home': teamLive ? 'Live' : null, // a teammate is playing an event
    friends: friends.length || null,
    shopping: priceAlerts.hits.length || null,
    // Suggestions waiting for you, on decks you still share.
    'friends-decks': social?.waiting.filter((id) => decks.some((d) => d.id === id && d.shared)).length || null,
  };
  // Phones: the open group's pages as tabs, out of the way while editing a deck.
  const pageTabs = isMobile && activeGroup && activeGroup.pages.length > 1 && !editingDeck && (
    <SlidingTabs
      className="sub-tabs"
      ariaLabel={`${activeGroup.label} pages`}
      active={tab}
      onSelect={setTab}
      items={activeGroup.pages.map(([id, label]) => ({ id, label, badge: badges[id] ?? null }))}
    />
  );
  const syncProblem = syncOn && (syncStatus === 'error' || pendingChoice);
  const shownCount = (currentSetId === 'runes' ? shownRunes : currentSetId === 'promos' ? shownPromos : currentCards ?? []).length;

  return (
    <div className={`app shell${railNarrow ? ' rail-narrow' : ''}`}>
      <a className="skip-link" href="#content" onClick={(e) => { e.preventDefault(); document.getElementById('content')?.focus(); }}>Skip to content</a>
      {!isMobile && (
        <Rail
          groups={NAV} active={tab} badges={badges} collapsed={railNarrow} onToggle={toggleRail}
          onSelect={setTab} onSearch={() => setPaletteOpen(true)} logo={social?.logo?.image ?? logoUrl} isMac={IS_MAC}
        />
      )}
      {isMobile && (
        <div className="subnav">
          <SlidingTabs
            className="nav-dock"
            ariaLabel="Sections"
            active={activeGroup?.id ?? 'settings'}
            onSelect={(id) => { const g = NAV.find(n => n.id === id); setTab(g ? lastPage[id] ?? g.pages[0][0] : id); }}
            items={[...NAV, SETTINGS_NAV].map(g => ({ id: g.id, label: g.short ?? g.label, icon: <NavIcon id={g.id} />, badge: g.id === 'settings' && syncProblem ? '!' : g.id === 'friends' && teamLive ? 'Live' : g.id === 'tournaments' ? badges.tournaments : null }))}
          />
        </div>
      )}

      <div className={`main${tab === 'collection' ? ' veil' : ''}`}>
        <main className="content" id="content" tabIndex={-1}>
          {pageTabs && <div className="page-subnav">{pageTabs}</div>}
          <div key={tab} className="page-enter">
            {tab === 'entry' ? (
              <SetEntry
                allCards={allCards}
                collection={collection}
                foilCollection={foilCollection}
                onAdjust={adjust}
                onAdjustFoil={adjustFoil}
                promosByCard={promoMap}
              />
            ) : tab === 'decks' || tab === 'deckcheck' ? (
              <Decks
                mode={tab === 'deckcheck' ? 'check' : 'builder'}
                onEditingChange={setDeckOpen}
                allCards={allCards}
                collection={collection}
                foilCollection={foilCollection}
                prices={prices}
                pricesLoading={pricesLoading}
                decks={decks}
                setDecks={setDecks}
                onOpenModal={setModalCard}
                newDeckLegend={newDeckLegend}
                onNewDeckConsumed={consumeNewDeckLegend}
                openDeck={openDeckReq}
                onOpenDeckConsumed={consumeOpenDeck}
                onOpenEvents={openEvents}
                sharedDeck={linkedDeck}
                onSharedDeckConsumed={consumeLinkedDeck}
                cardModalProps={deckCardProps}
                friends={friends}
                canShare={!!social?.enabled}
                live={liveShare}
              />
            ) : tab === 'tournaments' ? (
              <Tournaments
                decks={decks} setDecks={setDecks} allCards={allCards} live={liveShare} onOpenModal={setModalCard}
                onPlay={(deckId) => openDeckPage({ deckId, play: true })}
                onOpenDeck={(deckId) => openDeckPage({ deckId })}
                onNewDeck={() => setTab('decks')}
              />
            ) : tab === 'shopping' ? (
              <Shopping
                allCards={allCards}
                collection={collection}
                foilCollection={foilCollection}
                prices={prices}
                pricesLoading={pricesLoading}
                lookingFor={lookingFor}
                onToggleLF={toggleLF}
                onOpenModal={setModalCard}
                alerts={priceAlerts.alerts}
                setAlerts={priceAlerts.setAlerts}
                alertHits={priceAlerts.hits}
              />
            ) : tab === 'trade' ? (
              <TradeBinder
                allCards={allCards}
                collection={collection}
                foilCollection={foilCollection}
                prices={prices}
                pricesLoading={pricesLoading}
                lookingFor={lookingFor}
                upForTrade={upForTrade}
                onToggleLF={toggleLF}
                onToggleUFT={toggleUFT}
                onOpenModal={setModalCard}
              />
            ) : tab === 'merchant' ? (
              <TravelingMerchant
                allCards={allCards}
                collection={collection}
                foilCollection={foilCollection}
                prices={prices}
                pricesLoading={pricesLoading}
                merchant={merchant}
                setMerchant={setMerchant}
                vendorName={vendorName}
                setVendorName={setVendorName}
                onAdjust={adjust}
                onAdjustFoil={adjustFoil}
                onConsign={consign}
                onOpenModal={setModalCard}
              />
            ) : tab === 'stats' ? (
              <Stats
                allCards={allCards}
                collection={collection}
                foilCollection={foilCollection}
                prices={prices}
                pricesLoading={pricesLoading}
                onOpenModal={setModalCard}
              />
            ) : tab === 'friends' ? (
              <Friends
                allCards={allCards}
                collection={collection}
                foilCollection={foilCollection}
                lookingFor={lookingFor}
                upForTrade={upForTrade}
                prices={prices}
                pricesLoading={pricesLoading}
                onOpenModal={setModalCard}
                onOpenSettings={() => setTab('settings')}
              />
            ) : tab === 'home' ? (
              <TeamHome
                me={me} mine={myPerson} people={people} myDecks={decks} cardById={teamCardById}
                collection={collection} foilCollection={foilCollection} onGo={setTab} onOpenModal={setModalCard}
                onOpenMember={openMember} onOpenDeck={openSharedDeck} onOpenWanted={openWanted}
                onPlay={(deckId) => openDeckPage({ deckId, play: true })}
              />
            ) : tab === 'friends-home' ? (
              <FriendsHome
                me={me}
                mine={myPerson}
                people={people}
                allCards={allCards}
                cardById={teamCardById}
                prices={prices}
                onOpenModal={setModalCard}
                onOpenDeck={openSharedDeck}
                onOpenWanted={openWanted}
              />
            ) : tab === 'friends-borrow' ? (
              <BorrowPage
                decks={decks} people={people} mine={myPerson} cardById={teamCardById} printingsFor={teamPrintings}
                onOpenModal={setModalCard} onOpenMember={openMember}
              />
            ) : tab === 'friends-wanted' ? (
              <WantedPage people={people} mine={myPerson} cardById={teamCardById} onOpenModal={setModalCard} onOpenMember={openMember} />
            ) : tab === 'friends-decks' ? (
              <SharedDecks
                me={me}
                myDecks={decks}
                onUpdateDeck={(id, fn) => setDecks((prev) => prev.map((d) => (d.id === id ? fn(d) : d)))}
                allCards={allCards}
                collection={collection}
                foilCollection={foilCollection}
                onOpenModal={setModalCard}
                onCopyDeck={copyFriendDeck}
                onOpenDeck={(id) => { setOpenDeckReq({ deckId: id }); setTab('decks'); }}
              />
            ) : tab === 'settings' ? (
              <Settings
                allCards={allCards}
                collection={collection}
                foilCollection={foilCollection}
                onImport={handleImport}
                onReloadCards={reloadCards}
              />
            ) : tab === 'export' ? (
              <Export
                onImport={handleImport}
                allCards={allCards}
                collection={collection}
                foilCollection={foilCollection}
                prices={prices}
                pricesLoading={pricesLoading}
                lookingFor={lookingFor}
                upForTrade={upForTrade}
              />
            ) : (
              <>
                {/* Radiance notice — riftcodex hasn't ingested the set yet, so it
                    can't appear as a real tab; this self-removes once it has. */}
                {game.id === 'riftbound' && !setIds.includes('RAD') && game.features.setLogos.RAD && (
                  <div className="upcoming-set-banner">
                    <img src={game.features.setLogos.RAD} alt="Radiance" className="upcoming-set-logo" />
                    <span className="upcoming-set-text">
                      <strong>Radiance</strong> launches <strong>October 23, 2026</strong> — its cards will appear here automatically once the set releases.
                    </span>
                  </div>
                )}

                <header className="set-head">
                  <h1 className="sr-only">Cards</h1>
                  <div className="set-head-row">
                    <SetPicker
                      entries={setPickerEntries}
                      currentId={currentSetId}
                      onSelect={(id) => { setActiveSetId(id); document.querySelector('.content')?.scrollTo({ top: 0 }); }}
                    />
                    {statsRow}
                  </div>
                  {setProgressStats && (
                    <div className="set-progress">
                      <div className="set-progress-bar" aria-hidden="true">
                        <span className="seg-own" style={{width: setProgressStats.pct + '%'}}></span>
                        <span className="seg-partial" style={{width: setProgressStats.partialPct + '%'}}></span>
                      </div>
                      <div className="progress-legend">
                        <span className="legend-item"><span className="legend-swatch own" />{setProgressStats.playsets} of {setProgressStats.total} playsets</span>
                        <span className="legend-item"><span className="legend-swatch partial" />{setProgressStats.partial} in progress</span>
                        <span className="legend-item"><span className="legend-swatch" />{setProgressStats.missing} missing</span>
                        {setProgressStats.value != null && <span className="set-progress-value">{isAllSets ? '' : 'Set value '}{fmt$(setProgressStats.value)}</span>}
                      </div>
                    </div>
                  )}
                </header>

                {/* Search, filters, sort and view stay put while the cards scroll */}
                <div className="content-toolbar">
                  <div className="tool-search">
                    <SearchIcon />
                    <input
                      type="search" placeholder="Search cards…" aria-label="Search your collection"
                      value={filters.search} onChange={(e) => setFilters(f => ({ ...f, search: e.target.value }))}
                    />
                  </div>
                  {isMobile ? (
                    <button className="fm-btn mobile-filter-btn" onClick={() => setFiltersOpen(true)}>
                      <FilterIcon /> Filters{activeFilters > 0 && <span className="mobile-filter-count">{activeFilters}</span>}
                    </button>
                  ) : filterBar}
                  <div className="tool-end">
                    <div className="result-line">
                      <span role="status">{shownCount} card{shownCount === 1 ? '' : 's'}</span>
                      {activeFilters > 0 && <button className="btn-link" onClick={() => setFilters(DEFAULT_FILTERS)}>Clear {activeFilters === 1 ? 'filter' : 'all filters'}</button>}
                    </div>
                    <SortControl sort={sort} onChange={setSort} />
                    <div className="view-toggle" role="group" aria-label="View">
                      <button className={view === 'grid' ? 'active' : ''} aria-pressed={view === 'grid'} aria-label="Grid view" title="Grid view" onClick={() => setView('grid')}><GridIcon /></button>
                      <button className={view === 'list' ? 'active' : ''} aria-pressed={view === 'list'} aria-label="List view" title="List view" onClick={() => setView('list')}><RowsIcon /></button>
                    </div>
                  </div>
                </div>

                {/* Cards */}
                {shownCount === 0 ? (
                  <div className="status-placeholder">
                    <p>No cards {currentSetId && !isAllSets ? 'in this set ' : ''}match your filters.</p>
                    {!isAllSets && totalVisible > 0 && (
                      <button className="btn primary" onClick={() => setActiveSetId(ALL_SETS)}>
                        Show {totalVisible} from all sets
                      </button>
                    )}
                    {activeFilters > 0 && <button className="btn" onClick={() => setFilters(DEFAULT_FILTERS)}>Clear filters</button>}
                  </div>
                ) : currentSetId === 'runes' ? (
                  <RuneBox
                    allRuneCards={shownRunes}
                    collection={collection}
                    foilCollection={foilCollection}
                    prices={prices}
                    pricesLoading={pricesLoading}
                    onAdjust={adjust}
                    onAdjustFoil={adjustFoil}
                    onOpenModal={setModalCard}
                    lookingFor={lookingFor}
                    upForTrade={upForTrade}
                    onToggleLF={toggleLF}
                    onToggleUFT={toggleUFT}
                    onConsign={consign}
                    onUploadArt={uploadArt}
                    onRemoveArt={removeArt}
                  />
                ) : currentSetId === 'promos' ? (
                  <PromoBox
                    allPromoCards={shownPromos}
                    collection={collection}
                    foilCollection={foilCollection}
                    prices={prices}
                    pricesLoading={pricesLoading}
                    onAdjust={adjust}
                    onAdjustFoil={adjustFoil}
                    onOpenModal={setModalCard}
                    lookingFor={lookingFor}
                    upForTrade={upForTrade}
                    onToggleLF={toggleLF}
                    onToggleUFT={toggleUFT}
                    onConsign={consign}
                  />
                ) : (
                  view === 'list' ? (
                    <div className="card-list">
                      <div className="list-row list-head">
                        <span>#</span>
                        <span></span>
                        <span>Name</span>
                        <span>Type · {game.faction.label}</span>
                        <span>Price</span>
                        <span>Copies</span>
                      </div>
                      {currentCards.map(card => (
                        <ListRow
                          key={card.id}
                          card={card}
                          count={collection[card.id] ?? 0}
                          foilCount={foilCollection[card.id] ?? 0}
                          price={prices[card.tcgplayer_id] ?? null}
                          pricesLoading={pricesLoading}
                          onAdjust={adjust}
                          onAdjustFoil={adjustFoil}
                          onConsign={consign}
                          onOpenModal={setModalCard}
                        />
                      ))}
                    </div>
                  ) : (
                    <SetSection
                      key={currentSetId}
                      showSet={isAllSets}
                      setName={isAllSets ? 'All sets' : cardsBySet[currentSetId].label}
                      promo={!isAllSets && cardsBySet[currentSetId].promo}
                      cards={currentCards}
                      collection={collection}
                      foilCollection={foilCollection}
                      prices={prices}
                      pricesLoading={pricesLoading}
                      onAdjust={adjust}
                      onAdjustFoil={adjustFoil}
                      onOpenModal={setModalCard}
                      lookingFor={lookingFor}
                      upForTrade={upForTrade}
                      onToggleLF={toggleLF}
                      onToggleUFT={toggleUFT}
                      onConsign={consign}
                      promosByCard={promoMap}
                    />
                  )
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Phones: filters in a bottom sheet */}
      {isMobile && filtersOpen && tab === 'collection' && (
        <div className="sheet-backdrop" onClick={() => setFiltersOpen(false)}>
          <div className="filter-sheet" role="dialog" aria-label="Filters" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <span className="sheet-grip" aria-hidden="true" />
              <b>Filters</b>
              <button className="btn primary" onClick={() => setFiltersOpen(false)}>Done</button>
            </div>
            {filterBar}
          </div>
        </div>
      )}

      {paletteOpen && (
        <CommandPalette
          items={paletteItems}
          cards={allCards}
          onCard={setModalCard}
          onClose={() => setPaletteOpen(false)}
        />
      )}

      <CardModal
        card={modalCard}
        price={modalCard ? prices[modalCard.tcgplayer_id] ?? null : null}
        pricesLoading={pricesLoading}
        onClose={() => setModalCard(null)}
        onStartDeck={startDeckWithLegend}
        owners={modalOwners}
        onUploadArt={uploadArt}
        onRemoveArt={removeArt}
      >
        {modalCard && (
          <PrintingsList
            card={modalCard}
            printings={printingsOf(modalCard, printingIndex, promoMap)}
            collection={collection}
            foilCollection={foilCollection}
            prices={prices}
            onAdjust={adjust}
            onAdjustFoil={adjustFoil}
            onPick={setModalCard}
          />
        )}
      </CardModal>

      <FollowToasts onOpen={() => setTab('tournaments')} />
      <UpdateToast />
    </div>
  );
}
