import { memo, useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { isAlwaysFoil } from '../utils/playset';
import { ownedTotal, unitPrice, fmt$ } from '../utils/analysis';
import { exportDeckImage, exportSidingImage, exportBuildMapImage } from '../utils/deckImage';
import { buildNameMap, deckFromImport } from '../utils/parseDeckList';
import { indexPrintings, printingLabel } from '../utils/printings';
import { useGame } from '../games/GameContext';
import { useIsMobile } from '../hooks/useIsMobile';
import { DECK_LAYOUTS, loadDeckLayout, saveDeckLayout } from '../utils/deckLayout';
import { countMain, initBuilds, nodeList, playRates, snapshotZones, withVersion, promoteToCore } from '../utils/deckBuilds';
import { applyBatch, cutSuggestions, nextQty, zoneRoom } from '../utils/deckRules';
import { buildUid } from '../utils/deckBuilds';
import { deckRecord } from '../utils/matchups';
import { deckWants } from '../utils/deckPlanner';
import { findQuickCard, parseQuickAdd } from '../utils/quickAdd';
import { readTree, treePayload } from '../utils/treeShare';
import { reduceMotion } from '../utils/displayPrefs';
import { useSwipe } from '../hooks/useSwipe';
import MatchupBoard from '../components/MatchupBoard';
import SidingPractice from '../components/SidingPractice';
import TournamentMode from '../components/TournamentMode';
import CompareLists from '../components/CompareLists';
import DeckPlanner from '../components/DeckPlanner';
import { PriceMovers } from '../components/PriceTrend';
import DeckBuildGraph from '../components/DeckBuildGraph';
import CardStats from '../components/CardStats';
import CardModal from '../components/CardModal';
import DraftInput from '../components/DraftInput';
import ArtPicker from '../components/ArtPicker';
import PlaytestModal from '../components/PlaytestModal';
import MatchTracker from '../components/MatchTracker';
import OverflowMenu from '../components/OverflowMenu';
import { ZoneAdd, ZoneAddHover, ZoneAddSheet } from '../components/ZoneAdd';
import { playtestPool } from '../utils/playtest';
import { sharePayload, shareUrl, treeUrl, findShareCode, decodeShare, MAX_CODE } from '../utils/shareLink';
import { useStoredState } from '../hooks/useStoredState';
import { storageKeys } from '../games/storage';
import './deckBuilder.css';

// Deck shape (v2):
// { id, name, updatedAt, legendId, legendIds, championId,
//   main: {cardId:qty}, sideboard: {cardId:qty}, bench: {cardId:qty},
//   runes: {domain:count}, tags: {cardId:label}, arts: {cardId:printingId} }
//
// The deck's "identity" is game-specific (see game.deck.identity): Riftbound
// keeps a single `legendId` (+ chosen `championId`). Everything else — zones, sizes, validation, decklist text —
// reads from `game.deck` so this builder serves every game.
//
// `arts` is purely cosmetic — it picks which printing's image renders for a card.
// Deck contents, pricing and ownership always track the card id in the zone maps.

const TAGS = ['core', 'amazing', 'flex', 'bad'];
const TAG_COLOR = { core: 'var(--accent)', amazing: 'var(--ok)', flex: 'var(--warn)', bad: 'var(--miss)' };

const uid = () => `deck-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const sumQty = (m) => Object.values(m || {}).reduce((n, q) => n + q, 0);

const NO_LIB = { pool: [], results: [] };
const UNDO_MAX = 60;
const UNDO_MERGE_MS = 600;

const ZONE_LABEL = { main: 'main deck', sideboard: 'sideboard', bench: 'bench' };
const LOG_MAX = 400;
const GALLERY_SORTS = [['recent', 'Last edited'], ['played', 'Last played'], ['record', 'Best record'], ['name', 'Name'], ['need', 'Cheapest to build']];

// Change-log activity categories — drive the filter chips and the badge column.
const LOG_CATS = {
  add:      { label: 'Add',      color: 'oklch(0.76 0.18 150)' }, // green
  remove:   { label: 'Remove',   color: 'oklch(0.66 0.21 25)'  }, // red
  move:     { label: 'Move',     color: 'oklch(0.70 0.16 250)' }, // blue
  legend:   { label: 'Legend',   color: 'oklch(0.68 0.20 300)' }, // violet
  champion: { label: 'Champion', color: 'oklch(0.81 0.16 85)'  }, // amber
  rune:     { label: 'Rune',     color: 'oklch(0.74 0.14 195)' }, // cyan
  tag:      { label: 'Tag',      color: 'oklch(0.72 0.18 340)' }, // magenta
  art:      { label: 'Art',      color: 'oklch(0.77 0.15 120)' }, // lime
  import:   { label: 'Import',   color: 'oklch(0.72 0.17 45)'  }, // orange
  build:    { label: 'Build',    color: 'oklch(0.75 0.13 175)' }, // teal
  other:    { label: 'Other',    color: 'oklch(0.66 0.04 282)' }, // neutral
};
const LOG_CAT_ORDER = Object.keys(LOG_CATS);

// Append a change-log entry to a deck (returns a new deck).
function withLog(d, text, cat = 'other') {
  return { ...d, log: [...(d.log ?? []), { ts: Date.now(), text, cat }].slice(-LOG_MAX) };
}

function fmtLogTime(ts) {
  return new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

// Aggregate deck stats over the main deck + battlefields: cost curve,
// card-type composition, domain/color distribution, and tag counts.
function computeDeckStats(analysis, deck, R) {
  const MAXE = R.curveMax; // bucket MAXE+ together
  const curve = new Array(MAXE + 1).fill(0);
  const types = Object.fromEntries(R.statTypes.map(([, k]) => [k, 0]));
  const domains = {};
  let energySum = 0, energyCards = 0;
  for (const { card, qty } of [...analysis.mainRows, ...analysis.battlefieldRows]) {
    const t = R.typeOf(card); if (t in types) types[t] += qty;
    const e = card.attributes?.energy;
    if (e != null) { curve[Math.min(e, MAXE)] += qty; energySum += e * qty; energyCards += qty; }
    for (const dm of card.classification?.domain ?? []) domains[dm] = (domains[dm] ?? 0) + qty;
  }
  const tags = { core: 0, amazing: 0, flex: 0, bad: 0 };
  for (const label of Object.values(deck.tags ?? {})) if (label in tags) tags[label] += 1;
  return {
    curve, maxCurve: Math.max(1, ...curve), types, domains, tags,
    avgEnergy: energyCards ? energySum / energyCards : 0,
  };
}

// P(at least one hit) drawing `draws` cards without replacement from a
// population of `pop` cards containing `successes` successes.
function hyperAtLeastOne(pop, successes, draws) {
  if (successes <= 0 || pop <= 0) return 0;
  const n = Math.min(draws, pop);
  if (pop - successes < n) return 1; // fewer misses than draws — a hit is guaranteed
  let missChance = 1;
  for (let i = 0; i < n; i++) missChance *= (pop - successes - i) / (pop - i);
  return 1 - missChance;
}

// "Baited Hook" (Origins Gear): kill a friendly unit, look at the top 5 of the
// Main Deck, and may banish + play a unit from among them with Might up to 1
// more than the one killed. One row per unique unit in the deck — the odds of
// finding a legal target on the dig if that unit is the one sacrificed. The
// unit's own copy counts as already removed from the library (it's the one
// dying), and the deck is otherwise assumed fresh/unseen.
function computeBaitedHookOdds(analysis) {
  const units = analysis.mainRows.filter(({ card }) => card.classification?.type === 'Unit');
  if (!units.length) return null;
  const pop = Math.max(0, analysis.mainCount - 1); // library remaining after the kill
  return units
    .map(({ card, qty }) => {
      const might = card.attributes?.might ?? 0;
      const ceiling = might + 1;
      const qualifying = units.reduce((n, u) => ((u.card.attributes?.might ?? 0) <= ceiling ? n + u.qty : n), 0);
      const successes = Math.max(0, qualifying - 1); // minus the copy that's being killed
      return { card, qty, might, pct: hyperAtLeastOne(pop, successes, 5) };
    })
    .sort((a, b) => b.pct - a.pct || a.might - b.might || a.card.name.localeCompare(b.card.name));
}

// CSS color key for a faction pill: "Fury" → fury.
const factionKey = (label) => String(label).toLowerCase();

const newDeckObj = () => ({
  id: uid(), name: 'Untitled Deck', updatedAt: Date.now(),
  legendId: null, legendIds: [], bonusLegendIds: [], championId: null,
  main: {}, sideboard: {}, bench: {}, runes: {}, tags: {}, arts: {},
  notes: '', noteLog: [], log: [], matches: [], siding: [], builds: null,
});

// One library grid tile. Props are primitives (plus the card and a stable
// ref of handlers) so memo skips every tile whose state didn't change.
const LibTile = memo(function LibTile({ card, isLegend, inDeck, atCap, inMain, draggable, title, chosen, count, kind, factions: factionStr, costLabel, landscape, zoned, cap, qMain, qSide, qBench, rMain, rSide, rBench, yMain, ySide, yBench, acts }) {
  // Pointing at a tile with a mouse shows the zone buttons; they're only
  // rendered while shown, since the library holds hundreds of tiles.
  // On tiles too small to hold them they open below the art instead.
  const [hot, setHot] = useState(null); // null | 'tile' | 'below' | 'below end'
  const enter = (e) => {
    if (e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    const grid = e.currentTarget.closest('.db-lib-grid')?.getBoundingClientRect();
    setHot(r.width >= 106 ? 'tile' : grid && r.left + 122 > grid.right ? 'below end' : 'below');
  };
  const cost = card.attributes?.energy;
  const factions = factionStr ? factionStr.split('|') : [];
  return (
    <div
      className={`db-lib-tile${inDeck > 0 ? ' in-deck' : ''}${atCap ? ' at-cap' : ''}${chosen ? ' chosen' : ''}${landscape ? ' landscape' : ''}${zoned && hot ? ' hot' : ''}`}
      data-swipe={zoned ? card.id : undefined}
      data-card={card.id}
      onContextMenu={inMain ? (e) => { e.preventDefault(); acts.current.remove(card); } : undefined}
      draggable={draggable}
      onDragStart={draggable ? (e) => acts.current.dragStart(e, card) : undefined}
      onDragEnd={draggable ? (e) => acts.current.dragEnd(e) : undefined}
    >
      <span
        className="db-lib-art-wrap"
        onPointerEnter={enter}
        onPointerLeave={() => setHot(null)}
      >
      <button
        className="db-lib-art"
        onClick={(e) => acts.current.click(card, e)}
        disabled={atCap && !zoned}
        title={title}
      >
        {card.media?.image_url
          ? <img src={card.media.image_url} alt={card.name} loading="lazy" />
          : <span className="db-lib-ph">{card.name}</span>}
        {!atCap && !(zoned && hot) && <span className="db-lib-add">＋</span>}
        {factions.length > 0 && (
          <span className="db-lib-stripe" aria-hidden="true">
            {factions.map(f => <span key={f} style={{ background: `var(--d-${factionKey(f)})` }} />)}
          </span>
        )}
      </button>
      {(inDeck > 0 || chosen) && (
        <span className="db-lib-qty">
          {inMain > 0 && (
            <button className="db-lib-minus" onClick={() => acts.current.remove(card)} title={`Remove one ${card.name} from the main deck`} aria-label={`Remove one ${card.name}`}>−</button>
          )}
          <span className="db-lib-qty-n">{chosen ? 'Chosen'
            : count.startsWith('Bench') ? <><span className="db-lib-qty-long">Bench </span><span className="db-lib-qty-short">B</span>{count.slice(6)}</>
            : count}</span>
        </span>
      )}
      <button className="db-lib-info" onClick={() => acts.current.info(card)} title="Card info" aria-label={`${card.name} — card info`}>i</button>
      {zoned && hot && (
        <ZoneAdd
          className={hot} name={card.name} cap={cap}
          qty={{ main: qMain, sideboard: qSide, bench: qBench }}
          room={{ main: rMain, sideboard: rSide, bench: rBench }}
          why={{ main: yMain, sideboard: ySide, bench: yBench }}
          onAdd={(zone, n) => acts.current.add(card, zone, n)}
        />
      )}
      </span>
      <span className="db-lib-name" title={card.name}>{card.name}</span>
      <span className="db-lib-meta">
        {cost != null && !isLegend && <span className="db-lib-cost" title={costLabel}>{cost}</span>}
        {kind}
        {factions.length > 0 && <span className="db-lib-meta-dom">{factions.join(' / ')}</span>}
      </span>
    </div>
  );
});

// One deck-zone copy tile, memoized like LibTile. Its 🖌 button opens the art
// picker window.
const CopyTile = memo(function CopyTile({ card, artUrl, zone, tileKey, missing, chosen, tag, isPicked, dragging, canDrag, foil, artCount, customArt, landscape, selecting, acts }) {
  return (
    <div
      className={`db-mini-tile${missing ? ' short' : ''}${chosen ? ' chosen' : ''}${isPicked ? ' picked' : ''}${dragging ? ' dragging' : ''}${landscape ? ' landscape' : ''}`}
      data-swipe={selecting ? undefined : `${zone}|${card.id}`}
      draggable={canDrag}
      onDragStart={canDrag ? (e) => acts.current.dragStart(e, zone, card.id) : undefined}
      onDragEnd={canDrag ? () => acts.current.dragEnd() : undefined}
    >
      <button
        className="db-mini-tile-art"
        onClick={(e) => acts.current.open(card, zone, tileKey, isPicked, e)}
        aria-pressed={selecting ? isPicked : undefined}
        title={card.name}
      >
        {artUrl
          ? <img src={artUrl} alt={card.name} loading="lazy" />
          : <span className="db-lib-ph">{card.name}</span>}
        {foil && <span className="db-mini-foil" title="Foil" role="img" aria-label="Foil">F</span>}
        {chosen && <span className="db-mini-star">★</span>}
        {tag && <span className="db-mini-tag" style={{ background: TAG_COLOR[tag] }} />}
        {missing && <span className="db-mini-need" title="Not enough copies in your collection" />}
      </button>
      {artCount > 0 && (
        <div className="db-art tile">
          <button
            className={`db-art-btn${customArt ? ' custom' : ''}`}
            title={`Choose art — ${artCount} printings`}
            aria-label={`Choose art for ${card.name}`}
            onClick={e => acts.current.openArt(e, card.id)}
          >
            🖌
          </button>
        </div>
      )}
      <div className="db-mini-controls">
        <button className="db-mini-rm" title="Remove this copy" onClick={() => acts.current.remove(zone, card.id)}>✕</button>
        {zone !== 'main' && <button className="db-mini-to-main" title="To main deck" onClick={() => acts.current.move(card.id, zone, 'main')}>M</button>}
        {zone !== 'sideboard' && <button className="db-mini-to-sideboard" title="To sideboard" onClick={() => acts.current.move(card.id, zone, 'sideboard')}>SB</button>}
        {zone !== 'bench' && <button className="db-mini-to-bench" title="To bench" onClick={() => acts.current.move(card.id, zone, 'bench')}>B</button>}
        <select className="db-tag-select" value={tag} onChange={(e) => acts.current.tag(card.id, e.target.value)} title="Tag">
          <option value="">🏷 tag…</option>
          {TAGS.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
    </div>
  );
});

const NO_FRIENDS = [];

// Ensure a deck has all v2 fields, migrating an old { cards } deck if needed.
function normalizeDeck(deck, cardById) {
  const d = {
    legendId: null, legendIds: [], bonusLegendIds: [], championId: null, main: {}, sideboard: {}, bench: {}, runes: {}, tags: {}, arts: {},
    notes: '', noteLog: [], log: [], matches: [], siding: [], builds: null,
    ...deck,
  };
  if (deck && !deck.main && deck.cards) {
    const main = {};
    let legendId = d.legendId;
    for (const [id, qty] of Object.entries(deck.cards)) {
      const c = cardById.get(id);
      const t = c?.classification?.type;
      if (t === 'Legend') { if (!legendId) legendId = id; continue; }
      if (t === 'Rune') continue; // runes are now tracked abstractly by domain
      main[id] = qty;
    }
    d.main = main;
    d.legendId = legendId;
  }
  return d;
}

export default function DeckBuilder({
  allCards, collection, foilCollection, prices, pricesLoading,
  decks, setDecks, onOpenModal, newDeckLegend, onNewDeckConsumed, openDeck, onOpenDeckConsumed,
  sharedDeck, onSharedDeckConsumed, onEditingChange,
  cardModalProps, // (card) → price, art upload… for the builder's own card window
  // false on the GitHub Pages build, which has no collection: hides the
  // "need" markers, "To complete" and the Missing list.
  ownership = true,
  // Signed-in website only: friends' shared collections, and whether decks can be shared.
  friends = NO_FRIENDS, canShare = false,
}) {
  const game = useGame();
  // Friends who own a card, most copies first → [{ name, n }].
  const friendsWith = (card) => friends
    .map((f) => {
      const g = f.games?.[game.id] ?? {};
      return { name: f.name, n: ownedTotal(card, g.collection ?? {}, g.foil ?? {}) };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  const R = game.deck;
  const multi = R.identity.kind === 'multi';
  const deckCap = R.copyCap;
  // Identity accessors — hide single-legend vs multi-legend storage.
  // Does a champion unit belong to this legend? Games can say exactly
  // (Riftbound matches the legend's champion); otherwise any shared tag.
  const championFits = (card, legend) => {
    if (!card || !legend) return false;
    if (R.championFits) return R.championFits(card, legend);
    const tags = new Set(legend.tags ?? []);
    return (card.tags ?? []).some(t => tags.has(t));
  };
  const identityIds = (d) => (multi ? (d?.legendIds ?? []) : (d?.legendId ? [d.legendId] : []));
  const withIdentity = (d, ids) => (multi ? { ...d, legendIds: ids } : { ...d, legendId: ids[0] ?? null });

  const [activeId, setActiveId] = useState(null); // null → deck gallery; id → builder
  // Tell the Decks page whether a deck is open (it hides its mode switch then).
  useEffect(() => { onEditingChange?.(activeId != null); }, [activeId, onEditingChange]);
  const [libFilter, setLibFilter] = useState('');   // library search text
  // Library chip filters — each a list, so several can be on at once (Unit +
  // Spell, 4/5/6 energy). A card shows when it matches any chip in a row.
  const [libTypes, setLibTypes] = useState([]);      // types ([] = all)
  const [libDomains, setLibDomains] = useState([]);  // domains/colors ([] = all)
  const [libCosts, setLibCosts] = useState([]);      // cost buckets ([] = all; curveMax = "N+")
  const [libGroup, setLibGroup] = useState(() => {   // library grouping: set | cost | type | domain
    try { return localStorage.getItem('db-lib-group') || 'set'; } catch { return 'set'; }
  });
  // Cards per row in the library and deck grids (null = the default sizing).
  const readCols = (k) => { try { const n = parseInt(localStorage.getItem(k), 10); return Number.isFinite(n) ? n : null; } catch { return null; } };
  const [libCols, setLibColsState] = useState(() => readCols('db-lib-cols'));
  const [deckCols, setDeckColsState] = useState(() => readCols('db-deck-cols'));
  const saveCols = (k, set) => (n) => {
    set(n);
    try { if (n == null) localStorage.removeItem(k); else localStorage.setItem(k, String(n)); } catch { /* per-viewer convenience only */ }
  };
  const setLibCols = saveCols('db-lib-cols', setLibColsState);
  const setDeckCols = saveCols('db-deck-cols', setDeckColsState);
  const chooseLibGroup = (g) => {
    setLibGroup(g);
    try { localStorage.setItem('db-lib-group', g); } catch { /* per-viewer convenience only */ }
  };
  const [libSort, setLibSort] = useState(() => {     // order inside each group: cost | type | name
    try { return localStorage.getItem('db-lib-sort') || 'cost'; } catch { return 'cost'; }
  });
  const chooseLibSort = (s) => {
    setLibSort(s);
    try { localStorage.setItem('db-lib-sort', s); } catch { /* per-viewer convenience only */ }
  };
  const libSearchRef = useRef(null);
  // Layout: 'classic' (card grid + chip filters + deck as images) or
  // 'workspace' (filter sidebar + card pool + compact deck list). Same deck
  // logic either way; per device, also settable in Settings.
  const [layout, setLayout] = useState(loadDeckLayout);
  const ws = layout === 'workspace';
  const chooseLayout = (id) => {
    setLayout(id); saveDeckLayout(id); setArtPicker(null); setSel(null);
    // Workspace-only filters have no controls in Classic, so don't carry them over.
    setLibDomainsOff([]); setLibTypesOff([]); setLibOwnedOnly(false);
  };
  // Workspace filters: hidden domains / types (checkboxes), owned-only.
  const [libDomainsOff, setLibDomainsOff] = useState([]);
  const [libTypesOff, setLibTypesOff] = useState([]);
  const [libOwnedOnly, setLibOwnedOnly] = useState(false);
  const [libView, setLibView] = useState('grid');   // workspace pool: 'grid' | 'list'
  const [deckView, setDeckView] = useState('list'); // workspace deck: 'list' | 'visual'
  const [facetsOpen, setFacetsOpen] = useState(false); // phones: filters folded away
  const toggleIn = (setter, v) => setter(prev => prev.includes(v) ? prev.filter(x => x !== v) : [...prev, v]);
  // Drag and drop. `drag` describes the card in flight:
  //   { from: 'library', cardId }          — adds a copy to the zone it's dropped on
  //   { from: 'main'|'sideboard'|'bench', cardId } — moves a copy between zones,
  //                                          or removes one when dropped outside them
  // `dropZone` is the zone under the pointer, for the highlight.
  const [drag, setDrag] = useState(null);
  // Several deck cards at once: null, or { key: { zone, id, n } } while selecting.
  const [sel, setSel] = useState(null);
  const [comparing, setComparing] = useState(false);  // "Compare two lists" open
  const [planning, setPlanning] = useState(false);    // deck planner, over the deck list
  const [practice, setPractice] = useState(false);    // siding flashcards
  const [tournament, setTournament] = useState(false);
  const [playtest, setPlaytest] = useState(null); // { list, name } while the playtest window is open
  const [dropZone, setDropZone] = useState(null);
  // While a deck card is being dragged, the rest of the page is a drop target
  // that removes one copy ("drag out of the deck to remove"). Zones stop the
  // event before it gets here; pressing Esc cancels without any drop at all.
  // Nothing can change the deck mid-drag, so the handlers from the render that
  // started it are current for its whole flight.
  useEffect(() => {
    if (!drag || drag.from === 'library') return;
    const over = (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; };
    const drop = (e) => {
      e.preventDefault();
      endDrag();
      adjustZone(drag.from, drag.cardId, -1);
      flashToast(`Removed ${cardById.get(drag.cardId)?.name ?? ''} from ${ZONE_LABEL[drag.from]}`);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag]);

  // "/" jumps to the library search (unless you're already typing somewhere).
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '')) return;
      if (!libSearchRef.current) return;
      e.preventDefault();
      libSearchRef.current.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [libBrowseIdentity, setLibBrowseIdentity] = useState(false); // revisit step 1 after it's complete
  // Chosen-champion step (games with a chosen champion): shown right after
  // the legend is set, until a champion is picked or the step is skipped.
  const [libPickChampion, setLibPickChampion] = useState(false); // reopened from step 3
  const [champSkipped, setChampSkipped] = useState(false);
  const [libPickBonus, setLibPickBonus] = useState(false); // picking bonus legends (Neeko)
  const [libSection, setLibSection] = useState('main');     // after the champion: 'main' | 'battlefields'
  const [view, setView] = useState('build');         // center view: 'build' | 'builds' | 'details'
  // Phones: one pane at a time (library or deck), tap-to-select deck tiles
  // with an action bar in place of the hover overlay, and a toast on add.
  const isMobile = useIsMobile();
  // Phones: swipe a card right to add a copy, left to take one out.
  const libSwipeAct = useRef(null);
  const deckSwipeAct = useRef(null);
  const libSwipe = useSwipe(isMobile, libSwipeAct);
  const deckSwipe = useSwipe(isMobile && !sel, deckSwipeAct);
  useEffect(() => {
    if (!sel) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.card-modal')) setSel(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sel]);
  const [mobilePane, setMobilePane] = useState('cards'); // 'cards' | 'deck'
  const [picked, setPicked] = useState(null);            // { cardId, zone, key }
  const [addSheet, setAddSheet] = useState(null);        // card id whose "add to…" sheet is open
  const [info, setInfo] = useState(null);                // card window: { id, ids } — ids are what ‹ › step through
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  // With `undo`, the message stays longer and offers to take the change back.
  function flashToast(text, undo = false) {
    setToast({ text, undo, at: Date.now() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), undo ? 4500 : 1600);
  }
  const [collapsed, setCollapsed] = useState({});     // collapsed deck-panel sections
  const toggleCollapse = (key) => setCollapsed(c => ({ ...c, [key]: !c[key] }));
  const [copied, setCopied] = useState(false);
  const [imgBusy, setImgBusy] = useState(false);
  const [imgBench, setImgBench] = useState(false); // include the bench in the deck image
  // Deck image look, per device: 'showcase' (clean, the default), 'vivid'
  // (glow, foil, rays) or 'material' (Material 3).
  const [imgStyle, setImgStyle] = useState(() => {
    try { return localStorage.getItem('card-manager-deck-image-style') || 'showcase'; } catch { return 'showcase'; }
  });
  const chooseImgStyle = (v) => { setImgStyle(v); try { localStorage.setItem('card-manager-deck-image-style', v); } catch { /* per-device only */ } };
  // In-progress match entry (opponent legend, game result, dice-roll result).
  const [mOpp, setMOpp] = useState('');
  const [mResult, setMResult] = useState('W');
  const [mDice, setMDice] = useState('W');
  const [mBuild, setMBuild] = useState(null); // { deckId, id } — a build picked for Quick add; else the loaded one
  const [tracker, setTracker] = useState(false);   // live match tracker open
  const [eventName, setEventName] = useState('');  // "start an event" input
  const [gallerySort, setGallerySortState] = useState(() => { // see GALLERY_SORTS
    try { return localStorage.getItem('db-gallery-sort') || 'recent'; } catch { return 'recent'; }
  });
  const setGallerySort = (v) => { setGallerySortState(v); try { localStorage.setItem('db-gallery-sort', v); } catch { /* per-viewer convenience only */ } };
  const [galleryQ, setGalleryQ] = useState('');
  const [sidingOpp, setSidingOpp] = useState('');
  const [sidingCopied, setSidingCopied] = useState(false);
  const [sidingImgBusy, setSidingImgBusy] = useState(false);
  // Siding image: the art-forward showcase, or a plain printable tournament sheet.
  const [sidingStyle, setSidingStyle] = useState(() => {
    try { return localStorage.getItem('card-manager-siding-image-style') || 'showcase'; } catch { return 'showcase'; }
  });
  const chooseSidingStyle = (v) => { setSidingStyle(v); try { localStorage.setItem('card-manager-siding-image-style', v); } catch { /* per-device only */ } };
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  // The card whose art is being chosen (id), in its own window.
  const [artPicker, setArtPicker] = useState(null);
  // Notes per opposing legend, shared by every deck (synced with the rest).
  const [oppNotes, setOppNotes] = useStoredState(storageKeys(game.id).oppNotes, {});
  const [logCats, setLogCats] = useState([]); // active change-log filters ([] = all)
  const toggleLogCat = (c) => setLogCats(prev => prev.includes(c) ? prev.filter(x => x !== c) : [...prev, c]);

  // Create-and-open a new deck seeded with a Legend, triggered from a Legend
  // card's "Start a new deck" button. Flag-guarded so StrictMode's double effect
  // invocation (dev) can't create two decks; the flag resets when the signal clears.
  const startedRef = useRef(false);
  useEffect(() => {
    if (!newDeckLegend) { startedRef.current = false; return; }
    if (startedRef.current) return;
    startedRef.current = true;
    const legend = newDeckLegend;
    const deck = {
      ...withIdentity(newDeckObj(), [legend.id]),
      name: legend.name,
      runes: R.seedRunes ? R.seedRunes([legend]) : {},
      log: [{ ts: Date.now(), cat: 'legend', text: `Set legend: ${legend.name}` }],
    };
    setDecks(prev => [deck, ...prev]);
    setActiveId(deck.id);
    onNewDeckConsumed?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newDeckLegend, setDecks, onNewDeckConsumed]);

  const cardById = useMemo(() => {
    const m = new Map();
    for (const c of allCards) m.set(c.id, c);
    return m;
  }, [allCards]);

  const nameMap = useMemo(() => buildNameMap(allCards), [allCards]);

  // Every printing of every card, grouped by gameplay identity — collapses the
  // library to one tile per card and backs the per-card art picker.
  const printings = useMemo(() => indexPrintings(allCards), [allCards]);

  // A pasted share link is decoded (async) instead of parsed as a list.
  const shareCode = findShareCode(importText);
  const [sharedImport, setSharedImport] = useState(null); // { code, payload | null }
  useEffect(() => {
    if (!shareCode) return undefined;
    let live = true;
    decodeShare(shareCode).then(payload => { if (live) setSharedImport({ code: shareCode, payload }); });
    return () => { live = false; };
  }, [shareCode]);
  const sharedPreview = shareCode && sharedImport?.code === shareCode ? sharedImport : null;

  // Live preview of a pasted decklist — same parser the Deck Check uses.
  const importPreview = useMemo(
    () => (importText.trim() && !shareCode ? deckFromImport(importText, nameMap, game) : null),
    [importText, nameMap, game, shareCode],
  );

  // A deck from a share link → a new deck, opened.
  function addSharedDeck(p) {
    if (!p) return false;
    const known = (m) => Object.fromEntries(Object.entries(m || {}).filter(([id, q]) => cardById.has(id) && q > 0));
    const ids = (p.id ?? []).filter(id => cardById.has(id));
    const deck = {
      ...withIdentity(newDeckObj(), ids),
      name: p.n || 'Shared deck',
      bonusLegendIds: (p.bl ?? []).filter(id => cardById.has(id)),
      championId: p.ch && cardById.has(p.ch) ? p.ch : null,
      main: known(p.m), sideboard: known(p.s), bench: known(p.b), runes: { ...(p.r || {}) },
      notes: p.no ?? '',
      log: [{ ts: Date.now(), cat: 'import', text: 'Opened from a share link' }],
    };
    setDecks(prev => [deck, ...prev]);
    setActiveId(deck.id);
    return true;
  }
  // A whole build tree from a link or file → a new deck, opened.
  function addSharedTree(p) {
    const t = readTree(p, {
      gameId: game.id, hasCard: (id) => cardById.has(id), newId: buildUid,
      isFaction: (d) => (R.elementalFactions ?? game.faction.values).includes(d),
    });
    if (!t) return false;
    const legends = (ids, max) => ids.filter(id => cardById.get(id).classification?.type === 'Legend').slice(0, max);
    const deck = {
      ...withIdentity(newDeckObj(), legends(t.identityIds, R.identity.max)),
      name: t.name, bonusLegendIds: legends(t.bonusLegendIds, R.bonusLegends?.count ?? 0),
      ...t.active.list, builds: t.builds, siding: t.siding, notes: t.notes,
      log: [{ ts: Date.now(), cat: 'import', text: 'Opened a shared build tree' }],
    };
    setDecks(prev => [deck, ...prev]);
    setActiveId(deck.id);
    setView('builds');
    if (t.skipped) flashToast(`Opened without ${t.skipped} unknown card${t.skipped === 1 ? '' : 's'}`);
    return true;
  }
  const openShared = (p) => (p?.kind === 'build-tree' ? addSharedTree(p) : addSharedDeck(p));
  const sharedRef = useRef(null);
  useEffect(() => {
    if (!sharedDeck || cardById.size === 0 || sharedRef.current === sharedDeck) return;
    sharedRef.current = sharedDeck;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-off request from the page (a #deck= link)
    if (sharedDeck.g === game.id) openShared(sharedDeck);
    onSharedDeckConsumed?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedDeck, cardById]);

  // Open a list (the deck, or one build of it) on an outside deck site, e.g.
  // RiftAtlas. The legend(s) always come from the deck itself.
  function openOnline(list, name) {
    const O = R.openOnline;
    if (!O || !active) return;
    const { url, skipped } = O.link({
      ...list, legendId: active.legendId, bonusLegendIds: active.bonusLegendIds ?? [],
      championId: list.championId ?? null,
    }, cardById, name);
    if (!url) { flashToast(`Couldn't open this deck on ${O.site}`); return; }
    window.open(url, '_blank', 'noopener');
    if (skipped.length) flashToast(`Opened on ${O.site} without: ${[...new Set(skipped)].join(', ')}`);
  }

  async function shareList(list, name, notes) {
    const url = await shareUrl(sharePayload({
      gameId: game.id, name, identityIds: activeIdentityIds, bonusLegendIds: active?.bonusLegendIds ?? [], list, notes,
    }));
    try {
      await navigator.clipboard.writeText(url);
      flashToast('Share link copied');
    } catch {
      window.prompt('Copy this link:', url);
    }
  }

  const treeData = () => treePayload({
    gameId: game.id, deck: active, identityIds: activeIdentityIds,
    lists: new Map(active.builds.nodes.map(n => [n.id, nodeList(active, n)])),
  });
  async function shareTree() {
    const url = await treeUrl(treeData());
    if (url.length > MAX_CODE) { flashToast('Too big for a link. Use Save build tree as a file'); return; }
    try {
      await navigator.clipboard.writeText(url);
      flashToast(url.length > 2000 ? 'Link copied. It’s long, so a chat app may cut it off; a file always works' : 'Build tree link copied');
    } catch {
      window.prompt('Copy this link:', url);
    }
  }
  function saveTreeFile() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(treeData(), null, 1)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(active.name || 'deck').replace(/[^\w -]+/g, '').trim().slice(0, 60) || 'deck'} build tree.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  // A build tree file opens straight away; any other text goes in the box.
  async function importFile(file) {
    if (file.size > 2e6) { window.alert('That file is too big to be a deck.'); return; }
    const text = await file.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* a plain decklist */ }
    if (!data) { setImportText(text); return; }
    if (data.kind === 'build-tree' && openShared(data)) { setImportOpen(false); setImportText(''); return; }
    window.alert(`${file.name} isn't a ${game.label} build tree or decklist.`);
  }

  // Legends for the opponent dropdown — one per name (a legend can be reprinted
  // across sets), preferring the base (non-promo) printing's art.
  const legendCards = useMemo(() => {
    const candidates = allCards.filter(c => c.classification?.type === 'Legend'
      && !c.metadata?.alternate_art
      && !/\((Signature|Overnumbered|Metal)\)/i.test(c.name));
    // Base printings first so they win the de-dupe.
    candidates.sort((a, b) =>
      (game.promoFoldSets.has(a.set?.set_id) ? 1 : 0) - (game.promoFoldSets.has(b.set?.set_id) ? 1 : 0));
    const byName = new Map();
    for (const c of candidates) {
      const key = c.name.toLowerCase().trim();
      if (!byName.has(key)) byName.set(key, c);
    }
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [allCards, game]);

  const rawActive = decks.find(d => d.id === activeId) ?? null;
  const active = rawActive ? normalizeDeck(rawActive, cardById) : null;
  // Siding plans for the loaded build: its own plus the ones for every build.
  // A plan whose build was deleted falls back to every build.
  const visibleSiding = !active ? [] : (active.siding ?? []).filter(p => !p.buildId
    || p.buildId === active.builds?.activeId
    || !active.builds?.nodes.some(n => n.id === p.buildId));

  // ── deck mutations ────────────────────────────────────────────
  // Undo / redo, per deck. Each change records the deck as it was before it;
  // changes within UNDO_MERGE_MS of each other (typing) merge into one step.
  const undoRef = useRef(new Map()); // deckId → { past: [], future: [], at }
  const [, setHistTick] = useState(0);
  const histOf = (id) => {
    if (!undoRef.current.has(id)) undoRef.current.set(id, { past: [], future: [], at: 0 });
    return undoRef.current.get(id);
  };
  const mutate = useCallback((id, fn) => {
    setDecks(prev => prev.map(d => {
      if (d.id !== id) return d;
      const norm = normalizeDeck(d, cardById);
      const next = fn(norm);
      if (next === norm) return d; // nothing changed
      // StrictMode runs updaters twice in dev — the same `d` is only recorded once.
      const h = histOf(id);
      const now = Date.now();
      if (h.past[h.past.length - 1] !== d && now - h.at > UNDO_MERGE_MS) {
        h.past.push(d);
        if (h.past.length > UNDO_MAX) h.past.shift();
      }
      h.at = now;
      h.future = [];
      return { ...next, updatedAt: now };
    }));
    setHistTick(t => t + 1);
    // A newer change makes an earlier message's Undo button wrong.
    setToast(t => (t?.undo ? null : t));
  }, [setDecks, cardById]);
  // Start a new undo step, so the next change can be taken back on its own.
  const splitUndo = () => { histOf(active.id).at = 0; };
  function undoDeck() {
    if (!rawActive) return;
    const h = histOf(rawActive.id);
    if (!h.past.length) return;
    const back = h.past.pop();
    h.future.push(rawActive);
    h.at = 0;
    setDecks(prev => prev.map(d => (d.id === back.id ? back : d)));
    setHistTick(t => t + 1);
    flashToast('Undone');
  }
  function redoDeck() {
    if (!rawActive) return;
    const h = histOf(rawActive.id);
    if (!h.future.length) return;
    const fwd = h.future.pop();
    h.past.push(rawActive);
    h.at = 0;
    setDecks(prev => prev.map(d => (d.id === fwd.id ? fwd : d)));
    setHistTick(t => t + 1);
    flashToast('Redone');
  }
  const canUndo = rawActive ? (undoRef.current.get(rawActive.id)?.past.length ?? 0) > 0 : false;
  const canRedo = rawActive ? (undoRef.current.get(rawActive.id)?.future.length ?? 0) > 0 : false;
  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y — not while typing in a field.
  const undoKeys = useRef(null);
  const libActs = useRef(null);
  const copyActs = useRef(null);
  undoKeys.current = { undoDeck, redoDeck };
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undoKeys.current.undoDeck(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); undoKeys.current.redoDeck(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function createDeck() {
    const deck = newDeckObj();
    setDecks(prev => [deck, ...prev]);
    setActiveId(deck.id);
  }
  function importDeck() {
    const res = deckFromImport(importText, nameMap, game);
    if (res.matchedCount === 0) return; // nothing recognized
    const deck = {
      ...withIdentity(newDeckObj(), res.legendIds),
      name: res.name || 'Imported Deck',
      bonusLegendIds: res.bonusLegendIds ?? [],
      championId: res.championId,
      main: res.main,
      sideboard: res.sideboard,
      runes: res.runes,
      log: [{ ts: Date.now(), cat: 'import', text: `Imported ${res.matchedCount} card${res.matchedCount !== 1 ? 's' : ''}${res.unknown.length ? ` · ${res.unknown.length} line${res.unknown.length !== 1 ? 's' : ''} unmatched` : ''}` }],
    };
    // No runes in the list but we know the legend? Seed from its domains.
    if (R.seedRunes && sumQty(deck.runes) === 0 && identityIds(deck).length) {
      deck.runes = R.seedRunes(identityIds(deck).map(id => cardById.get(id)).filter(Boolean));
    }
    setDecks(prev => [deck, ...prev]);
    setActiveId(deck.id);
    setImportOpen(false);
    setImportText('');
  }

  function duplicateDeck(d) {
    const copy = { ...normalizeDeck(d, cardById), id: uid(), name: `${d.name} (copy)`, updatedAt: Date.now() };
    setDecks(prev => [copy, ...prev]);
    setActiveId(copy.id);
  }
  function deleteDeck(id) {
    const d = decks.find(x => x.id === id);
    const extra = [
      d?.builds?.nodes?.length ? `${d.builds.nodes.filter(n => n.kind !== 'note').length} builds` : '',
      d?.matches?.length ? `${d.matches.length} logged matches` : '',
    ].filter(Boolean).join(' and ');
    if (!window.confirm(`Delete "${d?.name ?? 'this deck'}"${extra ? ` and its ${extra}` : ''}? This can't be undone.`)) return;
    setDecks(prev => prev.filter(d => d.id !== id));
    if (activeId === id) { setActiveId(null); resetLibFilters(); } // back to gallery
  }

  function adjustZone(zone, cardId, delta) {
    const card = cardById.get(cardId);
    const name = card?.name ?? cardId;
    mutate(active.id, d => {
      const z = { ...d[zone] };
      const prev = z[cardId] ?? 0;
      const next = nextQty(z, zone, card, delta, R); // keeps to the copy and sideboard limits
      if (next === prev) return d; // no actual change (e.g. at cap or 0)
      if (next === 0) delete z[cardId]; else z[cardId] = next;
      const patch = { ...d, [zone]: z };
      // Dropping a champion from the main deck clears the chosen flag.
      if (zone === 'main' && next === 0 && d.championId === cardId) patch.championId = null;
      const zl = ZONE_LABEL[zone];
      const text = next === 0 ? `Removed ${name} from ${zl}`
        : prev === 0 ? `Added ${name} to ${zl}`
        : `${name} ${prev}× → ${next}× (${zl})`;
      return withLog(patch, text, next > prev ? 'add' : 'remove');
    });
  }

  function moveCard(cardId, from, to) {
    const name = cardById.get(cardId)?.name ?? cardId;
    mutate(active.id, d => {
      const card = cardById.get(cardId);
      const cap = card ? deckCap(card) : 3;
      const src = { ...d[from] };
      const dst = { ...d[to] };
      if (!src[cardId]) return d;
      if (to === 'sideboard' && sumQty(dst) >= R.sideboardMax) return d;
      if ((dst[cardId] ?? 0) >= cap) return d; // already at the copy limit there
      src[cardId] -= 1; if (src[cardId] <= 0) delete src[cardId];
      dst[cardId] = (dst[cardId] ?? 0) + 1;
      const patch = { ...d, [from]: src, [to]: dst };
      if (from === 'main' && !src[cardId] && d.championId === cardId) patch.championId = null;
      return withLog(patch, `Moved ${name}: ${ZONE_LABEL[from]} → ${ZONE_LABEL[to]}`, 'move');
    });
  }

  function addCard(card) {
    if (!active) return;
    if (card.classification?.type === 'Legend') {
      addIdentity(card);
      return;
    }
    adjustZone('main', card.id, +1);
  }

  // Add a Legend to the deck's identity. Single-legend games replace the
  // current legend; multi-legend games append up to the game's max, refusing
  // duplicates by name.
  function addIdentity(card) {
    mutate(active.id, d => {
      const ids = identityIds(d);
      if (ids.includes(card.id)) return d;
      let next, text;
      if (multi) {
        if (ids.length >= R.identity.max) return d;
        const key = R.identity.uniqueBy?.(card);
        if (key && ids.some(id => R.identity.uniqueBy(cardById.get(id) ?? {}) === key)) return d;
        next = [...ids, card.id];
        text = `Added legend: ${card.name}`;
      } else {
        next = [card.id];
        text = ids.length ? `Changed legend → ${card.name}` : `Set legend: ${card.name}`;
      }
      const patch = withIdentity(d, next);
      // A chosen champion must match the legend — drop one that no longer does.
      if (!multi && d.championId && !championFits(cardById.get(d.championId), card)) patch.championId = null;
      // Prepopulate the rune deck from the legend's domains if untouched.
      if (R.seedRunes && sumQty(d.runes) === 0) patch.runes = R.seedRunes([card]);
      return withLog(patch, text, 'legend');
    });
    resetLibFilters(); // moving to step 2 — drop any legend-name filter
  }
  function removeIdentity(cardId) {
    mutate(active.id, d => {
      const ids = identityIds(d);
      if (!ids.includes(cardId)) return d;
      return withLog(withIdentity(d, ids.filter(id => id !== cardId)), `Removed legend: ${cardById.get(cardId)?.name ?? ''}`, 'legend');
    });
    resetLibFilters(); // back to step 1
  }

  // Toggle a bonus legend (Neeko's picks): up to BL.count, all names different
  // from each other and from the starting legend.
  function toggleBonusLegend(card) {
    mutate(active.id, d => {
      const ids = d.bonusLegendIds ?? [];
      if (ids.includes(card.id)) {
        return withLog({ ...d, bonusLegendIds: ids.filter(id => id !== card.id) }, `Removed ${BL.label.toLowerCase()} pick: ${card.name}`, 'legend');
      }
      if (ids.length >= BL.count) return d;
      const taken = [d.legendId, ...ids].map(id => cardById.get(id)).filter(Boolean).map(c => BL.uniqueBy(c));
      if (taken.includes(BL.uniqueBy(card))) return d;
      return withLog({ ...d, bonusLegendIds: [...ids, card.id] }, `Added ${BL.label.toLowerCase()} pick: ${card.name}`, 'legend');
    });
  }

  function resetRunesFromLegend() {
    const cards = identityIds(active).map(id => cardById.get(id)).filter(Boolean);
    mutate(active.id, d => withLog({ ...d, runes: R.seedRunes(cards) }, 'Reset runes from legend', 'rune'));
  }
  function adjustRune(domain, delta) {
    mutate(active.id, d => {
      const runes = { ...d.runes };
      const prev = runes[domain] ?? 0;
      const next = Math.max(0, prev + delta);
      if (next === prev) return d;
      if (next === 0) delete runes[domain]; else runes[domain] = next;
      return withLog({ ...d, runes }, `${domain} runes ${prev} → ${next}`, 'rune');
    });
  }

  function chooseChampion(cardId) {
    mutate(active.id, d => {
      const id = cardId || null;
      if (d.championId === id) return d;
      const text = id ? `Chose champion: ${cardById.get(id)?.name ?? ''}` : 'Cleared chosen champion';
      return withLog({ ...d, championId: id }, text, 'champion');
    });
  }
  // Step 2: set the chosen champion and make sure a copy is in the main deck.
  function pickChampion(card) {
    mutate(active.id, d => {
      const main = { ...d.main };
      if (!main[card.id]) main[card.id] = 1;
      if (d.championId === card.id && d.main[card.id]) return d;
      return withLog({ ...d, main, championId: card.id }, `Chose champion: ${card.name}`, 'champion');
    });
    setLibPickChampion(false);
    setLibFilter('');
  }
  function setTag(cardId, label) {
    mutate(active.id, d => {
      const tags = { ...d.tags };
      const name = cardById.get(cardId)?.name ?? cardId;
      let text;
      if (!label || tags[cardId] === label) { delete tags[cardId]; text = `Untagged ${name}`; }
      else { tags[cardId] = label; text = `Tagged ${name}: ${label}`; }
      return withLog({ ...d, tags }, text, 'tag');
    });
  }

  // Pick which printing's art represents a card in this deck. Passing the base
  // printing (or null) clears the override back to the standard art.
  function setArt(cardId, printingId) {
    mutate(active.id, d => {
      const arts = { ...d.arts };
      const name = cardById.get(cardId)?.name ?? cardId;
      const base = printings.get(cardId)?.base;
      let text;
      if (!printingId || printingId === base?.id) {
        if (!(cardId in arts)) return d;
        delete arts[cardId];
        text = `Reset ${name} to standard art`;
      } else {
        if (arts[cardId] === printingId) return d;
        arts[cardId] = printingId;
        text = `${name} art → ${printingLabel(cardById.get(printingId))}`;
      }
      return withLog({ ...d, arts }, text, 'art');
    });
  }

  // The canonical rune card for a domain. Runes are counted per domain, not
  // per card, so this card stands in for them: its id keys the deck's art
  // override, which the rune rows and the exported image both read.
  function runeCardFor(domain) {
    return allCards.find(c => c.classification?.type === 'Rune'
      && printings.get(c.id)?.base === c
      && (c.classification?.domain ?? []).includes(domain)) ?? null;
  }

  // The printing whose art should render for a card in this deck — the chosen
  // alternate if there is one, otherwise the card itself.
  function artOf(card) {
    const id = card && active?.arts?.[card.id];
    return (id && cardById.get(id)) || card;
  }

  function setNotes(value) {
    mutate(active.id, d => ({ ...d, notes: value })); // draft edits aren't logged
  }
  // Commit the notes draft as a timestamped entry in the running note log.
  function addNote() {
    mutate(active.id, d => {
      const text = (d.notes ?? '').trim();
      if (!text) return d;
      return { ...d, notes: '', noteLog: [...(d.noteLog ?? []), { id: uid(), ts: Date.now(), text }] };
    });
  }
  function deleteNote(id) {
    mutate(active.id, d => ({ ...d, noteLog: (d.noteLog ?? []).filter(n => n.id !== id) }));
  }
  // ── builds: core package + hot-swappable variations ──────────
  function startBuilds() {
    mutate(active.id, d => withLog({ ...d, builds: initBuilds(d) }, 'Started a build tree', 'build'));
  }
  // Hot swap: the loaded build's list goes back into its node, then the
  // target's list is copied into the deck's zones.
  function switchBuild(id, deckId = active?.id) {
    const owner = deckId === active?.id ? active : decks.find(d => d.id === deckId);
    if (!owner) return;
    const shown = owner.builds?.nodes.find(n => n.id === id);
    mutate(deckId, d => {
      const b = d.builds;
      const target = b?.nodes.find(n => n.id === id);
      if (!target || target.kind === 'note' || b.activeId === id) return d;
      // The outgoing build keeps its list, plus a version if it changed since the last one.
      const nodes = b.nodes.map(n => (n.id === b.activeId && n.kind !== 'note' ? withVersion({ ...n, list: snapshotZones(d) }, snapshotZones(d)) : n));
      const L = target.list ?? {};
      return withLog({
        ...d,
        main: { ...(L.main || {}) }, sideboard: { ...(L.sideboard || {}) }, bench: { ...(L.bench || {}) },
        runes: L.runes ? { ...L.runes } : d.runes,
        championId: L.championId ?? null,
        builds: { ...b, nodes, activeId: id },
      }, `Loaded build: ${target.name}`, 'build');
    });
    setPicked(null);
    if (shown && shown.kind !== 'note' && owner.builds.activeId !== id) flashToast(`Loaded ${shown.name}`);
  }
  // Open a deck (and load one of its builds) on request from Ctrl+K.
  useEffect(() => {
    if (!openDeck) return;
    if (decks.some(d => d.id === openDeck.deckId)) {
      // A one-off request from outside (also updates the parent's decks) — an effect is the right place.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActiveId(openDeck.deckId);
      if (openDeck.buildId) { switchBuild(openDeck.buildId, openDeck.deckId); setView('builds'); }
    }
    onOpenDeckConsumed?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDeck]);
  function renderOppNote(legendId, compact = false) {
    if (!legendId) return null;
    const opp = cardById.get(legendId);
    return (
      <label className={`db-opp-note${compact ? ' compact' : ''}`}>
        <span>Notes vs {opp?.name ?? 'this legend'} <em>· every deck</em></span>
        <DraftInput
          key={legendId}
          multiline
          rows={compact ? 2 : 2}
          value={oppNotes[legendId] ?? ''}
          placeholder="How they play, what to hold, what to mulligan for…"
          onCommit={(v) => setOppNotes(m => {
            const next = { ...m };
            if (v.trim()) next[legendId] = v; else delete next[legendId];
            return next;
          })}
        />
      </label>
    );
  }
  const buildName = (id) => active?.builds?.nodes.find(n => n.id === id)?.name ?? null;
  // Builds a match can be credited to: loaded first, retired last, with their records.
  const matchBuilds = (() => {
    const b = active?.builds;
    if (!b?.nodes?.length) return [];
    const rec = new Map();
    for (const m of active.matches ?? []) {
      if (!m.buildId) continue;
      const r = rec.get(m.buildId) ?? { w: 0, l: 0 };
      if (m.result === 'W') r.w++; else r.l++;
      rec.set(m.buildId, r);
    }
    const rank = (n) => (n.id === b.activeId ? 0 : n.status === 'retired' ? 2 : 1);
    return b.nodes.filter(n => n.kind === 'build').sort((x, y) => rank(x) - rank(y)).map(n => {
      const r = rec.get(n.id);
      const extra = [n.id === b.activeId ? 'loaded' : n.status === 'retired' ? 'retired' : null, r ? `${r.w}–${r.l}` : null].filter(Boolean);
      return { id: n.id, name: n.name || 'Untitled build', label: `${n.name || 'Untitled build'}${extra.length ? ` (${extra.join(' · ')})` : ''}` };
    });
  })();
  const defaultMatchBuild = matchBuilds.some(o => o.id === active?.builds?.activeId) ? active.builds.activeId : null;
  const quickBuild = mBuild && mBuild.deckId === active?.id && (mBuild.id === null || matchBuilds.some(o => o.id === mBuild.id))
    ? mBuild.id : defaultMatchBuild;
  // Card search for the Builds panel's "Add a card" box: canonical printings
  // this deck's identity allows, names starting with the query first.
  function searchBuildCards(query) {
    const q = query.toLowerCase().trim();
    if (!q) return [];
    const hits = [];
    for (const c of allCards) {
      if (printings.get(c.id)?.base !== c || R.libraryExclude?.(c)) continue;
      if (c.classification?.type === 'Legend' || !c.name.toLowerCase().includes(q)) continue;
      if (!R.libraryFilter(c, identityCards)) continue;
      hits.push(c);
      if (hits.length >= 60) break;
    }
    const starts = (c) => (c.name.toLowerCase().startsWith(q) ? 0 : 1);
    return hits.sort((a, b) => starts(a) - starts(b) || a.name.localeCompare(b.name)).slice(0, 8);
  }
  // Decklist text for any build list, in the builder's own export format.
  function decklistFor(list) {
    if (!active || !list) return '';
    const d = { ...active, main: list.main || {}, sideboard: list.sideboard || {}, bench: list.bench || {}, runes: list.runes || active.runes, championId: list.championId ?? null };
    const an = computeAnalysis(d);
    const champ = d.championId && d.main[d.championId] ? cardById.get(d.championId) ?? null : null;
    return R.buildDecklistText({ deck: d, analysis: an, identityCards, champion: champ, bonusCards });
  }
  function clearLog() {
    mutate(active.id, d => ({ ...d, log: [] }));
  }

  // A match is tagged with the build the player picked (fields.buildId; null = none),
  // else the loaded build, and, during an event, the event + round.
  function saveMatch(fields) {
    mutate(active.id, d => {
      const ev = d.activeEventId ? (d.events ?? []).find(e => e.id === d.activeEventId) : null;
      const round = ev ? (d.matches ?? []).filter(m => m.eventId === ev.id).length + 1 : undefined;
      return {
        ...d,
        matches: [...(d.matches ?? []), {
          id: uid(), ts: Date.now(), ...fields,
          buildId: fields.buildId !== undefined ? fields.buildId : (d.builds?.activeId ?? null),
          ...(ev ? { eventId: ev.id, round } : {}),
        }],
      };
    });
  }
  function addMatch() {
    if (!mOpp) return;
    saveMatch({ oppLegendId: mOpp, result: mResult, dice: mDice, buildId: quickBuild });
    setMOpp('');
  }
  function startEvent(named) {
    const name = (typeof named === 'string' ? named : eventName).trim() || `Event ${new Date().toLocaleDateString()}`;
    const id = uid();
    mutate(active.id, d => ({ ...d, events: [...(d.events ?? []), { id, name, ts: Date.now() }], activeEventId: id }));
    setEventName('');
  }
  function endEvent() {
    mutate(active.id, d => ({
      ...d, activeEventId: null,
      events: (d.events ?? []).map(e => (e.id === d.activeEventId ? { ...e, endedAt: Date.now() } : e)),
    }));
  }
  function deleteEvent(id) {
    mutate(active.id, d => ({
      ...d, events: (d.events ?? []).filter(e => e.id !== id),
      activeEventId: d.activeEventId === id ? null : d.activeEventId ?? null,
      matches: (d.matches ?? []).map(m => (m.eventId === id ? { ...m, eventId: undefined, round: undefined } : m)),
    }));
  }
  // The plan for this opponent: this build's own first, then a shared one.
  const sidingFor = (oppId) => visibleSiding.find(p => p.oppLegendId === oppId && p.buildId)
    ?? visibleSiding.find(p => p.oppLegendId === oppId) ?? null;
  function deleteMatch(id) {
    mutate(active.id, d => ({ ...d, matches: (d.matches ?? []).filter(m => m.id !== id) }));
  }

  // ── siding (sideboard guide) ──────────────────────────────────
  function addSidingPlan(opp) {
    const oppLegendId = typeof opp === 'string' ? opp : sidingOpp;
    if (!oppLegendId) return;
    mutate(active.id, d => {
      // One plan per legend per build (a plan with no build covers every build).
      const buildId = d.builds?.activeId ?? null;
      if ((d.siding ?? []).some(p => p.oppLegendId === oppLegendId && (p.buildId ?? null) === buildId)) return d;
      return { ...d, siding: [...(d.siding ?? []), { id: uid(), oppLegendId, buildId, out: {}, in: {} }] };
    });
    setSidingOpp('');
  }
  // A plan belongs to one build, or to all of them (no buildId).
  function toggleSidingScope(plan) {
    const buildId = active.builds?.activeId ?? null;
    mutate(active.id, d => ({ ...d, siding: d.siding.map(p => (p.id === plan.id ? { ...p, buildId: p.buildId ? null : buildId } : p)) }));
  }
  function deleteSidingPlan(id) {
    mutate(active.id, d => ({ ...d, siding: (d.siding ?? []).filter(p => p.id !== id) }));
  }
  // side: 'out' draws from the main deck, 'in' draws from the sideboard.
  function adjustSiding(planId, side, cardId, delta) {
    mutate(active.id, d => {
      const avail = side === 'out' ? (d.main[cardId] ?? 0) : (d.sideboard[cardId] ?? 0);
      const siding = (d.siding ?? []).map(p => {
        if (p.id !== planId) return p;
        const m = { ...p[side] };
        const next = Math.max(0, Math.min(avail, (m[cardId] ?? 0) + delta));
        if (next === 0) delete m[cardId]; else m[cardId] = next;
        return { ...p, [side]: m };
      });
      return { ...d, siding };
    });
  }

  // ── library (browsable card grid) ─────────────────────────────
  // Two-step flow: with no legend chosen yet, the grid shows ONLY legends
  // (step 1); once a legend is set it shows the rest of the pool with legends
  // excluded (step 2), filtered by name/tags and an optional type chip.
  // Match name OR tags — champion identity (e.g. "Kennen") lives in tags,
  // since legend cards are named by title ("Heart of the Tempest").
  const activeIdentityIds = identityIds(active);
  const identityCards = activeIdentityIds.map(id => cardById.get(id)).filter(Boolean);
  const identityComplete = activeIdentityIds.length >= R.identity.max;
  // Bonus legends (Riftbound: Neeko, Blending In) — extra legends of any domain
  // the deck names while a granting card is in the main deck. The picks stay
  // saved if that card is taken out, but only count while it's in.
  const BL = R.bonusLegends;
  const bonusActive = !!(BL && active && Object.keys(active.main).some(id => BL.grantedBy(cardById.get(id))));
  const bonusCards = bonusActive
    ? (active.bonusLegendIds ?? []).map(id => cardById.get(id)).filter(Boolean)
    : null;
  // Names already taken by the starting legend + bonus picks ("none match names").
  const bonusTaken = bonusCards ? new Set([...identityCards, ...bonusCards].map(c => BL.uniqueBy(c))) : null;
  // Step 1 (pick identity) until the identity is complete; step 2 (add cards)
  // after — unless the user chose to browse legends again.
  // Legal chosen champions: champion units sharing a tag (the champion's
  // name, e.g. "Ahri") with the legend. One tile per card group, like the library.
  const legalChampions = R.hasChampion && identityCards.length
    ? allCards.filter(c =>
        printings.get(c.id)?.base === c &&
        c.classification?.supertype === 'Champion' &&
        c.classification?.type !== 'Legend' &&
        championFits(c, identityCards[0]))
    : [];
  const championNames = [...new Set(legalChampions.map(c => c.name.split(/ - |, /)[0]))];
  const libStage = !identityComplete || libBrowseIdentity ? 'identity'
    : libPickBonus && bonusActive ? 'bonus'
    : R.hasChampion && (libPickChampion || (!active?.championId && !champSkipped)) ? 'champion'
    : R.hasBattlefields && libSection === 'battlefields' ? 'battlefields'
    : 'cards';
  const bfStage = libStage === 'battlefields';
  // Past the identity/champion steps — the library shows the playable pool.
  const hasLegend = libStage === 'cards' || bfStage;
  const champStage = libStage === 'champion';
  const bonusStage = libStage === 'bonus';
  // Library results (plain function; React Compiler memoizes — see computeAnalysis).
  // Two-step flow: step 1 shows only legends; step 2 shows the rest of the pool,
  // restricted to cards playable under the chosen identity (game.deck.libraryFilter).
  // Library order: by set (the game's release order), then energy, then
  // color (the game's domain/color order; mono before multi, colorless last),
  // then name.
  const setRank = (c) => {
    const i = game.setOrder.indexOf(c.set?.set_id);
    return i === -1 ? 999 : i;
  };
  const colorRank = (c) => {
    const order = game.faction.values;
    const idx = (c.classification?.domain ?? []).map(d => order.indexOf(d)).filter(i => i !== -1);
    if (!idx.length) return order.length * 2;           // colorless / neutral
    return Math.min(...idx) * 2 + (idx.length > 1 ? 1 : 0);
  };
  // A card's domains/colors for the library's domain chips — the game can say
  // which count (Riftbound ignores "Colorless"); otherwise the raw list.
  const factionsOf = (c) => (R.cardFactions ? R.cardFactions(c) : (c.classification?.domain ?? []));
  const NEUTRAL = R.neutralLabel ?? game.faction.neutral ?? 'Neutral';
  const costOf = (c) => c.attributes?.energy;
  const costBucket = (c) => (costOf(c) == null ? null : Math.min(costOf(c), R.curveMax));

  // Library grouping — the heading a card sits under, and the order of the
  // headings. Within a group cards keep the set → cost → color → name order.
  const typeRank = (c) => R.typeOrder?.[R.typeOf(c)] ?? 50;
  const GROUPS = {
    set: {
      label: 'Set',
      key: (c) => c.set?.set_id ?? '',
      rank: setRank,
      title: (c) => game.setLabels[c.set?.set_id] ?? c.set?.set_id ?? 'Other',
    },
    cost: {
      label: R.costLabel,
      key: (c) => String(costBucket(c) ?? '-'),
      rank: (c) => costBucket(c) ?? 99,
      title: (c) => (costBucket(c) == null ? `No ${R.costLabel.toLowerCase()}`
        : `${costBucket(c)}${costBucket(c) === R.curveMax ? '+' : ''} ${R.costLabel}`),
    },
    type: {
      label: 'Type',
      key: (c) => R.typeOf(c) ?? '',
      rank: typeRank,
      title: (c) => R.typeOf(c) ?? 'Other',
    },
    domain: {
      label: game.faction.label,
      key: (c) => factionsOf(c).join('/') || NEUTRAL,
      rank: colorRank,
      title: (c) => factionsOf(c).join(' / ') || NEUTRAL,
    },
  };
  const group = GROUPS[libGroup] ?? GROUPS.set;
  // Library sort — the order inside each group. 'cost' keeps the set → cost →
  // color → name order; the others put their key first and fall back to it.
  const SORTS = {
    cost: { label: R.costLabel, cmp: () => 0 },
    type: { label: 'Type', cmp: (a, b) => typeRank(a) - typeRank(b) },
    name: { label: 'Name', cmp: (a, b) => a.name.localeCompare(b.name) },
  };
  const sort = SORTS[libSort] ?? SORTS.cost;
  const typesOf = (c) => (R.typesOf ? R.typesOf(c) : [R.typeOf(c)]);

  // "3 tideturner side" typed in the search box: the card it means, if any.
  const quick = hasLegend ? parseQuickAdd(libFilter) : null;
  const quickCard = quick ? findQuickCard(quick.name, allCards.filter(c => printings.get(c.id)?.base === c
    && !R.libraryExclude?.(c) && c.classification?.type !== 'Legend' && R.libraryFilter(c, identityCards))) : null;

  // Library results (plain function; React Compiler memoizes — see computeAnalysis).
  // `pool` is everything the current step can offer (stage + legality + search);
  // `results` is the pool narrowed by the type / domain / cost chips. Keeping
  // both lets the toolbar say how many cards the chips are hiding.
  function computeLibResults() {
    const q = (quickCard ? quick.name : libFilter).toLowerCase().trim();
    const matchQ = (c) => !q
      || c.name.toLowerCase().includes(q)
      || (c.tags ?? []).some(t => t.toLowerCase().includes(q))
      || typesOf(c).some(t => (t ?? '').toLowerCase() === q);
    const pool = allCards
      .filter(c => {
        // One tile per card: alt arts, premiums and promo reprints are separate
        // cards in the API, so keep only each group's canonical printing. Their
        // art stays reachable through the deck panel's art picker.
        if (printings.get(c.id)?.base !== c) return false;
        if (R.libraryExclude?.(c)) return false;            // runes, tokens…
        if (champStage) return legalChampions.includes(c) && matchQ(c);   // step 2 — legal champions only
        const isLegend = c.classification?.type === 'Legend';
        if (bonusStage) return isLegend && c.id !== active.legendId && matchQ(c); // bonus legends — any domain
        if (!hasLegend) return isLegend && matchQ(c);       // step 1 — legends only
        if (isLegend) return false;                         // later steps — everything but legends
        // Battlefields get their own step; the main-deck step shows the rest.
        const isBf = R.hasBattlefields && c.classification?.type === 'Battlefield';
        if (bfStage) return isBf && matchQ(c);
        if (isBf) return false;
        if (!R.libraryFilter(c, identityCards)) return false;      // only what the identity allows
        return matchQ(c);
      })
      .map(c => ({ card: c, }));
    const chips = libStage === 'cards' || libStage === 'identity' || bonusStage;
    const results = pool
      .filter(({ card: c }) => {
        if (!chips) return true;
        if (libTypes.length && !typesOf(c).some(t => libTypes.includes(t))) return false;
        if (libDomains.length) {
          const f = factionsOf(c);
          if (!(f.length ? f.some(d => libDomains.includes(d)) : libDomains.includes(NEUTRAL))) return false;
        }
        if (libCosts.length && !libCosts.includes(costBucket(c))) return false;
        if (libDomainsOff.length) {
          const f = factionsOf(c);
          if (f.length ? f.every(d => libDomainsOff.includes(d)) : libDomainsOff.includes(NEUTRAL)) return false;
        }
        // Hidden only when every type it answers to is unchecked (a champion
        // unit stays while either Champion or Unit is on).
        if (libTypesOff.length && typesOf(c).every(t => libTypesOff.includes(t))) return false;
        if (libOwnedOnly && ownership && ownedTotal(c, collection, foilCollection) <= 0) return false;
        return true;
      })
      .sort((a, b) =>
        group.rank(a.card) - group.rank(b.card) ||
        group.key(a.card).localeCompare(group.key(b.card)) ||
        sort.cmp(a.card, b.card) ||
        setRank(a.card) - setRank(b.card) ||
        (costOf(a.card) ?? 99) - (costOf(b.card) ?? 99) ||
        colorRank(a.card) - colorRank(b.card) ||
        a.card.name.localeCompare(b.card.name));
    return { pool, results };
  }
  // The library only shows on the Build tab — skip filtering and sorting the
  // whole card pool on every render elsewhere (Builds graph, Details).
  const { pool: libPool, results: libResults } = view === 'build' ? computeLibResults() : NO_LIB;
  // Chip options come from the pool, so a chip never leads to an empty grid.
  const libDomainOpts = (() => {
    const present = new Set(libPool.flatMap(r => factionsOf(r.card)));
    const order = R.libraryFactions ? R.libraryFactions(identityCards) : game.faction.values;
    const opts = [...order.filter(d => present.has(d)), ...[...present].filter(d => !order.includes(d))];
    if (libPool.some(r => !factionsOf(r.card).length)) opts.push(NEUTRAL);
    return opts;
  })();
  const libTypeOpts = R.libraryTypes.filter(t => libPool.some(r => typesOf(r.card).includes(t)));
  const libCostCounts = (() => {
    const n = new Array(R.curveMax + 1).fill(0);
    for (const r of libPool) { const b = costBucket(r.card); if (b != null) n[b] += 1; }
    return n;
  })();
  const libChipsOn = !!(libTypes.length || libDomains.length || libCosts.length || libDomainsOff.length || libTypesOff.length || libOwnedOnly);
  const clearLibChips = () => {
    setLibTypes([]); setLibDomains([]); setLibCosts([]);
    setLibDomainsOff([]); setLibTypesOff([]); setLibOwnedOnly(false);
  };
  // Workspace facet counts, over the pool before any facet is applied.
  const libDomainCount = (dm) => libPool.filter(r => (dm === NEUTRAL ? !factionsOf(r.card).length : factionsOf(r.card).includes(dm))).length;
  const libTypeCount = (t) => libPool.filter(r => typesOf(r.card).includes(t)).length;

  // Clear the library filter/type — called when the step flips (legend
  // set/removed) or the active deck changes, so a stale filter doesn't linger.
  const resetLibFilters = useCallback(() => {
    setLibFilter(''); setLibTypes([]); setLibDomains([]); setLibCosts([]); setLibBrowseIdentity(false);
    setLibDomainsOff([]); setLibTypesOff([]); setLibOwnedOnly(false);
    setLibPickChampion(false); setChampSkipped(false); setLibPickBonus(false); setLibSection('main');
  }, []);

  // How many copies of a card the active deck already holds (across every zone,
  // counting the legend/champion slots) — drives the library "in deck" badge/cap.
  function qtyInDeck(cardId) {
    if (!active) return 0;
    let n = (active.main[cardId] ?? 0) + (active.sideboard[cardId] ?? 0) + (active.bench[cardId] ?? 0);
    if (activeIdentityIds.includes(cardId)) n += 1;
    return n;
  }

  // What a list still needs from the collection: copies short and their cost.
  // `idIds` are legend / identity cards (one copy each).
  function shortfall(list, idIds = []) {
    if (!ownership || !list) return null;
    const want = new Map();
    for (const z of ['main', 'sideboard', 'bench']) {
      for (const [id, q] of Object.entries(list[z] || {})) want.set(id, (want.get(id) ?? 0) + q);
    }
    for (const id of idIds) want.set(id, (want.get(id) ?? 0) + 1);
    let cards = 0, cost = 0, unpriced = 0;
    for (const [id, q] of want) {
      const card = cardById.get(id);
      if (!card) continue;
      const short = Math.max(0, q - ownedTotal(card, collection, foilCollection));
      if (!short) continue;
      cards += short;
      const p = unitPrice(card, prices);
      if (p == null) unpriced += short; else cost += p * short;
    }
    return { cards, cost, unpriced };
  }

  // ── analysis (plain function; React Compiler memoizes) ────────
  // `deck` defaults to the open deck; the Builds tab passes a build's list
  // dressed as a deck to export it without loading it.
  function computeAnalysis(deck = active) {
    if (!deck) return null;
    const zoneCard = (id) => cardById.get(id);
    const legend = identityCards[0] ?? null;

    const mainRows = [];
    const battlefieldRows = [];
    let mainCount = 0;
    for (const [id, qty] of Object.entries(deck.main)) {
      const card = zoneCard(id); if (!card) continue;
      const row = { card, qty, owned: ownedTotal(card, collection, foilCollection), price: unitPrice(card, prices) };
      if (R.hasBattlefields && card.classification?.type === 'Battlefield') battlefieldRows.push(row);
      else { mainRows.push(row); mainCount += qty; }
    }
    // Deck order: set (release order), then color (domain order, mono before
    // multi, colorless last), then energy, then name.
    const sortRows = (rows) => rows.sort((a, b) =>
      setRank(a.card) - setRank(b.card) ||
      colorRank(a.card) - colorRank(b.card) ||
      (a.card.attributes?.energy ?? 99) - (b.card.attributes?.energy ?? 99) ||
      a.card.name.localeCompare(b.card.name));
    sortRows(mainRows); sortRows(battlefieldRows);

    const zoneRows = (zone) => Object.entries(deck[zone] || {}).map(([id, qty]) => {
      const card = zoneCard(id); return card ? { card, qty } : null;
    }).filter(Boolean).sort((a, b) => a.card.name.localeCompare(b.card.name));

    const allRows = [...mainRows, ...battlefieldRows, ...zoneRows('sideboard'), ...zoneRows('bench')];
    let deckValue = 0, missingCost = 0;
    const missing = [];
    for (const { card, qty } of allRows) {
      const price = unitPrice(card, prices) ?? 0;
      deckValue += price * qty;
      const short = Math.max(0, qty - ownedTotal(card, collection, foilCollection));
      if (short > 0) { missingCost += price * short; missing.push({ card, short, price }); }
    }
    for (const idCard of [...identityCards, ...(bonusCards ?? [])]) {
      const short = Math.max(0, 1 - ownedTotal(idCard, collection, foilCollection));
      const lp = unitPrice(idCard, prices) ?? 0;
      deckValue += lp;
      if (short > 0) { missingCost += lp; missing.push({ card: idCard, short, price: lp }); }
    }
    missing.sort((a, b) => (b.price ?? 0) * b.short - (a.price ?? 0) * a.short);

    return {
      legend, identityCards,
      mainRows, battlefieldRows, battlefieldCount: battlefieldRows.reduce((n, r) => n + r.qty, 0),
      sideboardRows: zoneRows('sideboard'), benchRows: zoneRows('bench'),
      mainCount, runeCount: sumQty(deck.runes), sideboardCount: sumQty(deck.sideboard),
      deckValue, missingCost, missing,
    };
  }
  const analysis = computeAnalysis();
  // Champions currently in the main deck — the pickable chosen-champion options.
  const championOptions = analysis
    ? analysis.mainRows.filter(r => r.card.classification?.supertype === 'Champion').map(r => r.card)
    : [];
  // The chosen champion is only valid while it's in the main deck.
  const champion = championOptions.find(c => c.id === active?.championId) ?? null;

  // Build steps: Legend → Chosen Champion → Main Deck → (Neeko legends) →
  // Battlefields. Each can be revisited from the step bar; later ones open
  // once the identity is complete.
  function goStep(id) {
    setLibFilter(''); setLibTypes([]); setLibDomains([]); setLibCosts([]);
    setLibDomainsOff([]); setLibTypesOff([]);
    setLibBrowseIdentity(id === 'identity');
    setLibPickChampion(id === 'champion');
    setLibPickBonus(id === 'bonus');
    if (id === 'cards' || id === 'battlefields' || id === 'bonus') setChampSkipped(true);
    setLibSection(id === 'battlefields' ? 'battlefields' : 'main');
  }
  const steps = !active ? [] : [
    { id: 'identity', label: R.identity.label, done: identityComplete,
      sub: multi ? `${activeIdentityIds.length}/${R.identity.max}` : null },
    ...(R.hasChampion ? [{ id: 'champion', label: 'Champion', done: !!champion }] : []),
    { id: 'cards', label: R.stepCopy.mainStep ?? 'Main Deck', done: analysis.mainCount === R.main.max,
      sub: `${analysis.mainCount}/${R.main.max}` },
    ...(bonusActive ? [{ id: 'bonus', label: BL.label, done: bonusCards.length === BL.count,
      sub: `${bonusCards.length}/${BL.count}` }] : []),
    ...(R.hasBattlefields ? [{ id: 'battlefields', label: 'Battlefields', done: analysis.battlefieldCount === R.battlefieldTarget,
      sub: `${analysis.battlefieldCount}/${R.battlefieldTarget}` }] : []),
  ];
  const stepIndex = Math.max(0, steps.findIndex(st => st.id === libStage));
  const nextStep = steps[stepIndex + 1] ?? null;

  // Match record for this deck.
  const matches = active?.matches ?? [];
  const mWins = matches.filter(m => m.result === 'W').length;
  const mLosses = matches.length - mWins;
  const mWinPct = matches.length ? Math.round((mWins / matches.length) * 100) : 0;
  const mDiceWins = matches.filter(m => m.dice === 'W').length;
  const mDiceLosses = matches.filter(m => m.dice === 'L').length;
  const events = active?.events ?? [];
  const activeEvent = active?.activeEventId ? events.find(e => e.id === active.activeEventId) ?? null : null;
  const eventRecord = (id) => {
    const ms = matches.filter(m => m.eventId === id);
    const w = ms.filter(m => m.result === 'W').length;
    return { w, l: ms.length - w, n: ms.length, ms };
  };

  const stats = analysis ? computeDeckStats(analysis, active, R) : null;
  const hasBaitedHook = analysis?.mainRows.some(r => r.card.name === 'Baited Hook') ?? false;
  const baitedHookOdds = hasBaitedHook ? computeBaitedHookOdds(analysis) : null;
  const checklist = analysis ? R.validate({ deck: active, analysis, identityCards, champion, bonusCards }) : [];
  // The loaded build. The core is a partial list by design, so while it's
  // loaded, "not finished yet" checks are ignored (going over a limit isn't).
  const loadedNode = active?.builds?.nodes.find(n => n.id === active.builds.activeId) ?? null;
  const coreLoaded = loadedNode?.kind === 'core';
  // Counted zones render as progress meters in the deck panel; every other
  // checklist row (legend, champion, RAM…) stays a chip.
  const meterKeys = new Set(['main', 'battlefields', 'runes', 'sb']);
  const meter = (key, label, n, min, max, extra = {}) => ({
    key, label, n, target: min === max ? max : `${min}–${max}`,
    // A sideboard (min 0) is never "to do"; a zone with a target is done when it's in range.
    state: n > max ? 'over' : n >= min && (min > 0 || n > 0) ? 'ok' : coreLoaded ? 'core' : 'todo',
    pct: Math.min(100, (n / Math.max(1, max)) * 100),
    ...extra,
  });
  const meters = !analysis ? [] : [
    meter('main', 'Main', analysis.mainCount, R.main.min, R.main.max),
    ...(R.hasRunes ? [meter('runes', 'Runes', analysis.runeCount, R.runeTarget, R.runeTarget)] : []),
    ...(R.hasBattlefields ? [meter('battlefields', 'Battlefields', analysis.battlefieldCount, R.battlefieldTarget, R.battlefieldTarget)] : []),
    { ...meter('sb', 'Sideboard', analysis.sideboardCount, 0, R.sideboardMax, { hint: `Up to ${R.sideboardMax} cards` }), target: R.sideboardMax },
  ];
  const checkChips = checklist.filter(r => !meterKeys.has(r.key)
    && !(coreLoaded && !r.ok && !r.warn && !r.over));
  const hasTags = stats && Object.values(stats.tags).some(n => n > 0);
  const domainEntries = stats ? Object.entries(stats.domains).sort((a, b) => b[1] - a[1]) : [];
  const maxDomain = domainEntries.length ? domainEntries[0][1] : 1;

  // Build the plain-text decklist — the exact section format the importer reads.
  function buildDecklistText() {
    if (!active || !analysis) return '';
    return R.buildDecklistText({ deck: active, analysis, identityCards, champion, bonusCards });
  }

  async function copyDecklist() {
    const text = buildDecklistText();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  async function exportImage() {
    if (!active || !analysis) return;
    setImgBusy(true);
    // Export the art the deck actually shows, but keep each card's own name —
    // the chosen printing carries a variant suffix we don't want on the image.
    const asShown = (card) => card && { ...card, media: artOf(card).media };
    try {
      const identity = identityCards.map(c => [R.identity.kind === 'multi' ? 'Legend' : R.identity.label, asShown(c)]);
      for (const c of bonusCards ?? []) identity.push([BL.label.replace(/s$/, ''), asShown(c)]);
      if (R.hasChampion && champion) identity.push(['Champion', asShown(champion)]);
      const shown = (rows) => rows.map(r => ({ ...r, card: asShown(r.card) }));
      // The image reads like a decklist: by type (champions first), then cost.
      const byTypeThenCost = (rows) => [...rows].sort((a, b) =>
        (R.typeOrder?.[R.typeOf(a.card)] ?? 50) - (R.typeOrder?.[R.typeOf(b.card)] ?? 50) ||
        (a.card.attributes?.energy ?? 99) - (b.card.attributes?.energy ?? 99) ||
        a.card.name.localeCompare(b.card.name));
      // Rune deck as real rune cards — one canonical printing per domain.
      const runeRows = R.hasRunes
        ? Object.entries(active.runes).filter(([, n]) => n > 0).map(([dm, qty]) => {
            const card = runeCardFor(dm);
            return card ? { card: asShown(card), qty } : null;
          }).filter(Boolean)
        : [];
      const factions = [...new Set(identityCards.flatMap(c => R.identityFactions(c)))];
      await exportDeckImage({
        deckName: active.name,
        identity,
        sections: [
          { label: 'Main Deck', rows: shown(byTypeThenCost(analysis.mainRows)) },
          { label: 'Battlefields', rows: shown(analysis.battlefieldRows), landscape: true },
          { label: 'Rune Deck', rows: runeRows },
          { label: 'Sideboard', rows: shown(byTypeThenCost(analysis.sideboardRows)) },
          ...(imgBench ? [{ label: 'Bench', rows: shown(byTypeThenCost(analysis.benchRows)) }] : []),
        ],
        meta: {
          style: imgStyle,
          gameLabel: game.label,
          factions: factions.map(f => ({ label: f, color: `var(--d-${factionKey(f)})` })),
          counts: [
            ['Main deck', analysis.mainCount, R.main.min === R.main.max ? R.main.max : undefined],
            ...(R.hasBattlefields ? [['Battlefields', analysis.battlefieldCount, R.battlefieldTarget]] : []),
            ...(R.hasRunes ? [['Runes', analysis.runeCount, R.runeTarget]] : []),
            ['Sideboard', analysis.sideboardCount],
          ],
          curve: stats.curve,
          curveMax: R.curveMax,
          costLabel: R.costLabel,
          avg: stats.avgEnergy,
          types: R.statTypes.filter(([, k]) => stats.types[k] > 0).map(([label, k]) => [label, stats.types[k]]),
        },
      });
    } catch (e) {
      window.alert(`Image export failed — a card image blocked the canvas. ${e?.message ?? ''}`);
    } finally {
      setImgBusy(false);
    }
  }

  async function copySidingGuide() {
    if (!active || !visibleSiding.length) return;
    let out = `${active.name} — Siding Guide\n\n`;
    for (const p of visibleSiding) {
      const opp = cardById.get(p.oppLegendId)?.name ?? 'Unknown legend';
      const outList = Object.entries(p.out).map(([id, q]) => `-${q} ${cardById.get(id)?.name ?? ''}`).join(', ');
      const inList = Object.entries(p.in).map(([id, q]) => `+${q} ${cardById.get(id)?.name ?? ''}`).join(', ');
      out += `vs ${opp}\n  OUT: ${outList || '—'}\n  IN:  ${inList || '—'}\n\n`;
    }
    await navigator.clipboard.writeText(out.trimEnd());
    setSidingCopied(true);
    setTimeout(() => setSidingCopied(false), 1800);
  }

  async function exportSidingGuideImage() {
    if (!active || !visibleSiding.length) return;
    setSidingImgBusy(true);
    // Show the art the deck displays for each card, but keep its own name.
    const asShown = (card) => card && { ...card, media: artOf(card).media };
    const rowsOf = (obj) => Object.entries(obj ?? {})
      .map(([id, qty]) => ({ card: asShown(cardById.get(id)), qty }))
      .filter(r => r.card);
    try {
      await exportSidingImage({
        deckName: active.name,
        legend: asShown(identityCards[0]),
        meta: {
          gameLabel: game.label,
          style: sidingStyle,
          factions: [...new Set(identityCards.flatMap(c => R.identityFactions(c)))]
            .map(f => ({ label: f, color: `var(--d-${factionKey(f)})` })),
        },
        plans: visibleSiding.map(p => ({
          opp: asShown(cardById.get(p.oppLegendId)),
          out: rowsOf(p.out),
          in: rowsOf(p.in),
        })),
      });
    } catch (e) {
      window.alert(`Image export failed — a card image blocked the canvas. ${e?.message ?? ''}`);
    } finally {
      setSidingImgBusy(false);
    }
  }

  // ── drag and drop ─────────────────────────────────────────────
  // Desktop only (HTML5 drag events don't fire for touch); phones keep the
  // tap-to-select action bar.
  const canDrag = !isMobile;

  function startDrag(e, info) {
    e.dataTransfer.effectAllowed = info.from === 'library' ? 'copy' : 'move';
    e.dataTransfer.setData('text/plain', info.cardId); // required by some browsers to start a drag
    // Drag the card art itself, not the tile with its hover controls.
    const img = e.currentTarget.querySelector('img');
    if (img) {
      const r = img.getBoundingClientRect();
      e.dataTransfer.setDragImage(img, r.width / 2, r.height / 2);
    }
    setArtPicker(null);
    // Defer so the browser snapshots the drag image before the highlight re-render.
    requestAnimationFrame(() => setDrag(info));
  }
  function endDrag() { setDrag(null); setDropZone(null); }

  // Would dropping the dragged card on `zone` do anything?
  function dropAllowed(zone, info = drag) {
    if (!info || !active) return false;
    if (info.from === zone) return true; // dropping back in place is fine (a no-op)
    const card = cardById.get(info.cardId);
    if (!card) return false;
    if (zone === 'sideboard' && sumQty(active.sideboard) >= R.sideboardMax) return false;
    return (active[zone][info.cardId] ?? 0) < deckCap(card);
  }

  function dropOn(zone) {
    const info = drag;
    endDrag();
    if (!info || info.from === zone || !dropAllowed(zone, info)) return;
    const name = cardById.get(info.cardId)?.name ?? '';
    if (info.from === 'library') {
      adjustZone(zone, info.cardId, +1);
      flashToast(`Added ${name} to ${ZONE_LABEL[zone]}`);
    } else {
      moveCard(info.cardId, info.from, zone);
      flashToast(`Moved ${name} to ${ZONE_LABEL[zone]}`);
    }
  }

  // Props that make a deck-panel section a drop target for `zone`.
  function dropProps(zone) {
    if (!canDrag) return {};
    return {
      onDragOver: (e) => {
        if (!drag) return;
        const ok = dropAllowed(zone);
        if (ok) { e.preventDefault(); e.dataTransfer.dropEffect = drag.from === 'library' ? 'copy' : 'move'; }
        e.stopPropagation(); // don't let the "drag out to remove" catch-all see it
        if (dropZone !== zone) setDropZone(zone);
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && dropZone === zone) setDropZone(null);
      },
      onDrop: (e) => { e.preventDefault(); e.stopPropagation(); dropOn(zone); },
    };
  }
  const dropClass = (zone) => (!drag ? ''
    : ` db-drop${dropAllowed(zone) ? ' ok' : ' no'}${dropZone === zone ? ' over' : ''}${drag.from === zone ? ' origin' : ''}`);

  // ── art picker ────────────────────────────────────────────────
  // A paintbrush badge on cards that exist in more than one printing; it opens
  // a window to pick which art the deck shows.
  function renderArtPicker(card, place) {
    const group = printings.get(card.id);
    if (!group || group.printings.length < 2) return null;
    return (
      <div className={`db-art ${place}`}>
        <button
          className={`db-art-btn${artPicker === card.id ? ' open' : ''}${active.arts[card.id] ? ' custom' : ''}`}
          title={`Choose art — ${group.printings.length} printings`}
          aria-label={`Choose art for ${card.name}`}
          onClick={e => { e.stopPropagation(); setArtPicker(card.id); }}
        >
          🖌
        </button>
      </div>
    );
  }

  // ── deck-zone card tile (one tile per physical copy) ─────────────
  // Each copy of a card shows as its own small image, so a 3-of appears as
  // three cards. Remove / move / tag controls appear on hover.
  // Every card in a zone, in the order the deck shows them.
  const zoneIds = (zone) => (zone === 'main'
    ? [...analysis.mainRows, ...analysis.battlefieldRows]
    : zone === 'sideboard' ? analysis.sideboardRows : analysis.benchRows).map(r => r.card.id);
  copyActs.current = {
    open: (card, zone, key, isPicked, e) => (sel || e?.ctrlKey || e?.metaKey ? toggleSel(`${zone}|${key}`, { zone, id: card.id, n: 1 }) : isMobile ? setPicked(isPicked ? null : { cardId: card.id, zone, key }) : openInfo(card, zoneIds(zone))),
    remove: (zone, cardId) => adjustZone(zone, cardId, -1),
    move: (cardId, from, to) => moveCard(cardId, from, to),
    tag: (cardId, v) => setTag(cardId, v),
    openArt: (e, cardId) => { e.stopPropagation(); setArtPicker(cardId); },
    dragStart: (e, zone, cardId) => startDrag(e, { from: zone, cardId }),
    dragEnd: () => endDrag(),
  };
  function renderCopyTile(card, zone, key, missing) {
    const isPicked = sel ? !!sel[`${zone}|${key}`] : picked?.zone === zone && picked?.key === key;
    const group = printings.get(card.id);
    return (
      <CopyTile
        key={key}
        card={card} artUrl={artOf(card).media?.image_url ?? ''} zone={zone} tileKey={key} missing={!!missing}
        landscape={R.typeOf(card) === 'Battlefield'}
        chosen={active.championId === card.id} tag={active.tags[card.id] ?? ''} isPicked={isPicked}
        dragging={!!(drag && drag.from === zone && drag.cardId === card.id)} canDrag={canDrag && !sel} selecting={!!sel}
        foil={isAlwaysFoil(card)}
        artCount={group && group.printings.length >= 2 ? group.printings.length : 0}
        customArt={!!active.arts[card.id]}
        acts={copyActs}
      />
    );
  }

  // Expand a zone's rows into one tile per physical copy (a playset shows 3).
  // Copies beyond the number owned are flagged as "need".
  function renderZoneTiles(rows, zone) {
    return rows.flatMap(({ card, qty, owned }) => {
      const have = owned ?? ownedTotal(card, collection, foilCollection);
      return Array.from({ length: qty }, (_, i) =>
        renderCopyTile(card, zone, `${card.id}-${i}`, ownership && i >= have));
    });
  }

  // Collapsible section header for the deck panel.
  function zoneHead(key, title, countNode) {
    return (
      <button className="db-section-head db-section-toggle" onClick={() => toggleCollapse(key)}>
        <span className="db-section-title"><span className="db-chevron">{collapsed[key] ? '▸' : '▾'}</span>{title}</span>
        {countNode}
      </button>
    );
  }

  // What a library card does in the current step, shared by the grid tile and
  // the workspace list row: in-deck count, cap, click action, label.
  function libCardInfo(card) {
    const isLegend = card.classification?.type === 'Legend';
    // Bonus-legend picking: a tile toggles the pick; one is blocked once the
    // picks are full or its name is already taken.
    const bonusPicked = bonusStage && (bonusCards ?? []).some(c => c.id === card.id);
    const bonusBlocked = bonusStage && !bonusPicked
      && ((bonusCards ?? []).length >= BL.count || bonusTaken.has(BL.uniqueBy(card)));
    const inDeck = bonusStage ? (bonusPicked ? 1 : 0) : qtyInDeck(card.id);
    // Cards and battlefields can go to any zone, several copies at a time.
    const zoned = !isLegend && (libStage === 'cards' || bfStage);
    const { cap, qty, room, why } = zoneRoom(card, active, R, analysis?.battlefieldCount ?? 0);
    // Faded once the main deck can't take another. Bench copies don't count.
    // A legend that isn't in the deck is still blocked once the identity is full.
    const atCap = bonusStage ? bonusBlocked
      : zoned ? room.main === 0
      : !champStage && (inDeck >= cap || (isLegend && multi && inDeck === 0 && identityComplete));
    const played = qty.main + qty.sideboard;
    const count = isLegend || bonusStage ? '✓' : played ? `×${played}` : `Bench ${qty.bench}`;
    // Copies that live in the main deck can be taken back out from the tile.
    const inMain = !isLegend && !champStage && !bonusStage ? (active.main[card.id] ?? 0) : 0;
    // A mouse click adds one to the main deck (the other choices show on
    // hover); a tap or the Enter key opens the zone choices instead.
    const onClick = (e) => {
      const viaMouse = e?.detail > 0 && e.nativeEvent?.pointerType !== 'touch';
      if (zoned && (isMobile || !viaMouse)) { setAddSheet(card.id); return; }
      pick();
    };
    const pick = () => {
      if (zoned && atCap) { flashToast(`${card.name}: ${why.main.charAt(0).toLowerCase()}${why.main.slice(1)} in the main deck`); return; }
      if (champStage) { pickChampion(card); if (isMobile) flashToast(`Chosen champion: ${card.name}`); return; }
      if (bonusStage) { toggleBonusLegend(card); if (isMobile) flashToast(`${bonusPicked ? 'Removed' : 'Added'} ${card.name}`); return; }
      if (zoned) addCopies(card, 'main', 1); else { addCard(card); if (isMobile) flashToast(`Added ${card.name}`); }
    };
    const removeOne = () => { if (inMain) adjustZone('main', card.id, -1); };
    // Cards (not legends/champion picks) can be dragged into any zone — even
    // one whose copy limit the main deck has reached, e.g. a 4th copy to bench.
    const libDraggable = canDrag && (libStage === 'cards' || bfStage);
    const title = champStage ? `Choose ${card.name} as your champion`
      : bonusStage ? (bonusPicked ? `Remove ${card.name} from ${BL.label}`
        : bonusBlocked ? `${card.name} — ${(bonusCards ?? []).length >= BL.count ? `${BL.count} already chosen` : 'name already chosen'}`
        : `Add ${card.name} to ${BL.label}`)
      : atCap ? `${card.name} — ${(zoned && why.main) || `at max (${cap})`}${inMain ? ' · right-click to remove one' : ''}`
      : `Add ${card.name}${inMain ? ' · right-click to remove one' : ''}`;
    const actionLabel = champStage ? (active.championId === card.id ? 'Chosen' : 'Choose')
      : bonusStage ? (bonusPicked ? 'Remove' : 'Pick')
      : isLegend ? (inDeck ? 'Chosen' : 'Choose') : 'Add';
    return { isLegend, bonusPicked, inDeck, atCap, inMain, onClick, pick, removeOne, libDraggable, title, actionLabel, zoned, cap, qty, room, why, count };
  }
  function addCopies(card, zone, n) {
    splitUndo();
    adjustZone(zone, card.id, n);
    flashToast(`Added ${n > 1 ? `${n} × ` : ''}${card.name} to ${ZONE_LABEL[zone]}`, true);
  }
  // Add (or with a negative count, remove) copies, as far as the limits allow.
  function putCopies(card, zone, n) {
    if (n < 0) {
      const k = Math.min(-n, active[zone][card.id] ?? 0);
      if (!k) { flashToast(`No ${card.name} in the ${ZONE_LABEL[zone]}`); return; }
      splitUndo();
      adjustZone(zone, card.id, -k);
      flashToast(`Removed ${k > 1 ? `${k} × ` : ''}${card.name} from ${ZONE_LABEL[zone]}`, true);
      return;
    }
    const { room, why } = zoneRoom(card, active, R, analysis.battlefieldCount);
    const k = Math.min(n, room[zone]);
    if (!k) { flashToast(`${card.name}: ${why[zone].charAt(0).toLowerCase()}${why[zone].slice(1)}`); return; }
    addCopies(card, zone, k);
    if (k < n) flashToast(`Added ${k} × ${card.name}; no more fit in the ${ZONE_LABEL[zone]}`, true);
  }
  libSwipeAct.current = (id, dir) => { const c = cardById.get(id); if (c) putCopies(c, 'main', dir); };
  deckSwipeAct.current = (key, dir) => {
    const at = key.indexOf('|');
    const c = cardById.get(key.slice(at + 1));
    if (c) putCopies(c, key.slice(0, at), dir);
  };
  // Arrow keys move between library cards; on a card, M / S / B add a copy to
  // that zone, − takes one out of the main deck and I opens its details.
  function onLibKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || !e.target.matches('.db-lib-art')) return;
    const tiles = [...e.currentTarget.querySelectorAll('.db-lib-art:not(:disabled)')];
    const i = tiles.indexOf(e.target);
    const box = (el) => el.getBoundingClientRect();
    // The nearest tile in the row above or below.
    const vertical = (dir) => {
      const me = box(e.target), x = me.left + me.width / 2;
      const rest = (dir > 0 ? tiles.slice(i + 1) : tiles.slice(0, i).reverse()).filter(t => (dir > 0 ? box(t).top >= me.bottom : box(t).bottom <= me.top));
      if (!rest.length) return null;
      const row = box(rest[0]).top;
      return rest.filter(t => Math.abs(box(t).top - row) < 4).reduce((a, b) => (Math.abs(box(b).left + box(b).width / 2 - x) < Math.abs(box(a).left + box(a).width / 2 - x) ? b : a));
    };
    const to = { ArrowRight: () => tiles[i + 1], ArrowLeft: () => tiles[i - 1], ArrowDown: () => vertical(1), ArrowUp: () => vertical(-1) }[e.key];
    if (to) { e.preventDefault(); to()?.focus(); return; }
    const card = cardById.get(e.target.closest('[data-card]')?.dataset.card);
    if (!card) return;
    const zone = { m: 'main', s: 'sideboard', b: 'bench' }[e.key.toLowerCase()];
    if (e.key.toLowerCase() === 'i') { e.preventDefault(); openInfo(card, libIds()); }
    else if (!libCardInfo(card).zoned) return;
    else if (zone) { e.preventDefault(); putCopies(card, zone, 1); }
    else if (e.key === '-') { e.preventDefault(); putCopies(card, 'main', -1); }
  }

  // ── several cards at once ─────────────────────────────────────
  const toggleSel = (key, pick) => setSel(s => {
    const next = { ...(s ?? {}) };
    if (next[key]) delete next[key]; else next[key] = pick;
    return next;
  });
  const selCount = sel ? Object.values(sel).reduce((n, p) => n + p.n, 0) : 0;
  function runBatch(action) {
    const picks = Object.values(sel ?? {});
    const { done, skipped } = applyBatch(active, picks, action, R, cardById);
    const s = done === 1 ? '' : 's';
    const text = action.kind === 'tag' ? (action.tag ? `Tagged ${done} card${s}: ${action.tag}` : `Untagged ${done} card${s}`)
      : action.kind === 'remove' ? `Removed ${done} card${s}`
      : `Moved ${done} card${s} to ${ZONE_LABEL[action.to]}`;
    if (done) {
      splitUndo();
      mutate(active.id, d => withLog(applyBatch(d, picks, action, R, cardById).deck, text, action.kind));
      setSel({});
    }
    flashToast(done ? `${text}${skipped ? `; ${skipped} didn’t fit` : ''}` : 'None of those fit there', done > 0);
  }
  // Card window over the builder: ‹ › step through the list it was opened from.
  const openInfo = (card, ids) => setInfo({ id: card.id, ids: ids?.includes(card.id) ? ids : [card.id] });
  const libIds = () => libResults.map(r => r.card.id);

  // A library grid tile — click to add the card to the deck. The tile is a
  // memoized component: adding one card re-renders that tile only, not the
  // whole library. Handlers go through a ref so they stay current.
  libActs.current = {
    click: (card, e) => libCardInfo(card).onClick(e),
    info: (card) => openInfo(card, libIds()),
    add: addCopies,
    remove: (card) => libCardInfo(card).removeOne(),
    dragStart: (e, card) => startDrag(e, { from: 'library', cardId: card.id }),
    dragEnd: (e) => endDrag(e),
  };
  function renderLibTile({ card }) {
    const { isLegend, inDeck, atCap, inMain, libDraggable, title, zoned, cap, qty, room, why, count } = libCardInfo(card);
    const chosen = champStage && active.championId === card.id;
    return (
      <LibTile
        key={card.id}
        card={card} isLegend={isLegend} inDeck={inDeck} atCap={atCap} inMain={inMain}
        draggable={libDraggable} title={title} chosen={chosen} count={count}
        landscape={R.typeOf(card) === 'Battlefield'}
        kind={R.typeOf(card)} factions={factionsOf(card).join('|')}
        costLabel={R.costLabel} acts={libActs}
        zoned={zoned} cap={cap} qMain={qty.main} qSide={qty.sideboard} qBench={qty.bench}
        rMain={room.main} rSide={room.sideboard} rBench={room.bench}
        yMain={why.main} ySide={why.sideboard} yBench={why.bench}
      />
    );
  }

  // Library results with a heading wherever a new group starts.
  function renderGrouped(results, renderItem, headClass = 'db-lib-set') {
    return results.flatMap((r, i) => {
      const key = group.key(r.card);
      const item = renderItem(r);
      if (i > 0 && group.key(results[i - 1].card) === key) return [item];
      let n = 0;
      for (let j = i; j < results.length && group.key(results[j].card) === key; j++) n++;
      return [
        <div key={`grp-${key}`} className={headClass}>
          <span>{group.title(r.card)}</span><span className="db-lib-set-n">{n}</span>
        </div>,
        item,
      ];
    });
  }

  // Workspace: a library card as a list row.
  function renderLibRow({ card }) {
    const { isLegend, inDeck, atCap, inMain, onClick, removeOne, libDraggable, title, actionLabel, zoned, cap, qty, room, why, count } = libCardInfo(card);
    const cost = card.attributes?.energy;
    const factions = factionsOf(card);
    const color = factions[0] ? `var(--d-${factionKey(factions[0])})` : 'var(--text-3)';
    return (
      <div
        key={card.id}
        data-swipe={zoned ? card.id : undefined}
        className={`ws-lib-row${inDeck > 0 ? ' in-deck' : ''}${atCap ? ' at-cap' : ''}`}
        onContextMenu={inMain ? (e) => { e.preventDefault(); removeOne(); } : undefined}
        draggable={libDraggable}
        onDragStart={libDraggable ? (e) => startDrag(e, { from: 'library', cardId: card.id }) : undefined}
        onDragEnd={libDraggable ? endDrag : undefined}
      >
        <span className="ws-cost" style={{ '--dc': color }}>{cost ?? '–'}</span>
        <button className="ws-lib-row-name" onClick={() => openInfo(card, libIds())} title="View details">
          {card.media?.image_url && <img src={card.media.image_url} alt="" loading="lazy" />}
          <span>{card.name}</span>
        </button>
        <span className="ws-lib-row-type">{R.typeOf(card)}</span>
        <span className="ws-lib-row-dom">{factions.join(' / ') || NEUTRAL}</span>
        <span className="ws-lib-row-qty">{inDeck > 0 ? count : ''}</span>
        <ZoneAddHover enabled={zoned} name={card.name} cap={cap} qty={qty} room={room} why={why} onAdd={(zone, n) => addCopies(card, zone, n)}>
          <button className="btn ws-lib-row-add" onClick={onClick} disabled={atCap && !zoned} title={title}>{atCap && !isLegend ? 'Max' : actionLabel}</button>
        </ZoneAddHover>
      </div>
    );
  }

  // Sort menu shared by both layouts (sits beside Group).
  function renderLibSort() {
    return (
      <label className="db-lib-group">
        <span>Sort</span>
        <select value={libSort} onChange={e => chooseLibSort(e.target.value)}>
          {Object.entries(SORTS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
        </select>
      </label>
    );
  }

  // Search box shared by both layouts.
  function renderLibSearch() {
    return (
      <div className="db-lib-search">
        <span className="db-lib-search-icon" aria-hidden="true">⌕</span>
        <input
          ref={libSearchRef}
          className="db-lib-filter"
          type="search"
          aria-label="Search cards"
          placeholder={champStage ? 'Search champions…' : bfStage ? 'Search battlefields…' : hasLegend ? (isMobile ? 'Search, or “3 gust side”' : 'Search, or type “3 gust side” to add') : 'Search legends or champions…'}
          value={libFilter}
          onChange={e => setLibFilter(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') { setLibFilter(''); e.currentTarget.blur(); }
            else if (e.key === 'Enter' && quickCard) { e.preventDefault(); putCopies(quickCard, quick.zone, quick.qty); setLibFilter(''); }
          }}
          aria-describedby={quick ? 'db-quick' : undefined}
        />
        {quick && (
          <span className="db-quick" id="db-quick" role="status">
            {quickCard ? <><kbd>Enter</kbd> {quick.qty < 0 ? 'removes' : 'adds'} <b>{Math.abs(quick.qty)} × {quickCard.name}</b> {quick.qty < 0 ? 'from' : 'to'} {ZONE_LABEL[quick.zone]}</> : <>No card your deck can play matches “{quick.name}”</>}
          </span>
        )}
        {!isMobile && !libFilter && <kbd className="db-lib-kbd" title="Press / to search">/</kbd>}
      </div>
    );
  }

  // Empty-result message shared by both layouts.
  function renderLibEmpty() {
    return (
      <div className="db-zone-empty">{champStage && !libFilter
        ? <>No champion units match this legend yet. <button className="btn ghost" onClick={() => setChampSkipped(true)}>Continue without one</button></>
        : libChipsOn && libPool.length
          ? <>No cards match these filters. <button className="btn ghost" onClick={clearLibChips}>Clear filters</button></>
          : <>No {champStage ? 'champions' : bfStage ? 'battlefields' : hasLegend ? 'cards' : 'legends'} match{libFilter ? <> “{libFilter}”. <button className="btn ghost" onClick={() => setLibFilter('')}>Clear search</button></> : '.'}</>}</div>
    );
  }

  // ── Workspace layout: filter sidebar + card pool ───────────────
  function renderWorkspaceLibrary() {
    const showFacets = (hasLegend || libStage === 'identity' || bonusStage) && !bfStage && libPool.length > 0;
    const totalLabel = champStage ? (libPool.length === 1 ? 'champion' : 'champions') : bfStage ? 'battlefields' : hasLegend ? 'cards' : 'legends';
    return (
      <div className="ws-lib">
        {showFacets && (
          <aside className={`ws-facets${facetsOpen ? ' open' : ''}`} aria-label="Filters">
            <button className="ws-facets-toggle btn" onClick={() => setFacetsOpen(o => !o)} aria-expanded={facetsOpen}>
              Filters{libChipsOn ? ' · on' : ''}
            </button>
            <div className="ws-facets-body">
              {hasLegend && identityCards.length > 0 && (
                <div className="ws-facet-note">
                  Showing cards legal for <b>{identityCards.map(c => c.name.split(/ - |, /)[0]).join(' + ')}</b>
                  <span className="db-legend-domains">
                    {identityCards.flatMap(c => R.identityFactions(c)).map((dm, i) => (
                      <span key={`${dm}-${i}`} className="db-domain-pill" style={{ color: `var(--d-${factionKey(dm)})` }}>{dm}</span>
                    ))}
                  </span>
                </div>
              )}
              {libDomainOpts.length > 1 && (
                <fieldset className="ws-facet">
                  <legend>{game.faction.label}</legend>
                  {libDomainOpts.map(dm => {
                    const color = dm === NEUTRAL ? 'var(--text-2)' : `var(--d-${factionKey(dm)})`;
                    return (
                      <label key={dm} className="ws-check">
                        <input type="checkbox" checked={!libDomainsOff.includes(dm)} onChange={() => toggleIn(setLibDomainsOff, dm)} />
                        <span className="db-rune-dot" style={{ background: color }} />
                        <span className="ws-check-label">{dm}</span>
                        <span className="ws-check-n">{libDomainCount(dm)}</span>
                      </label>
                    );
                  })}
                </fieldset>
              )}
              {hasLegend && (
                <fieldset className="ws-facet">
                  <legend>{R.costLabel}</legend>
                  <div className="ws-cost-chips">
                    {libCostCounts.map((n, e) => (
                      <button
                        key={e}
                        className={`db-lib-chip db-lib-chip-cost${libCosts.includes(e) ? ' active' : ''}`}
                        aria-pressed={libCosts.includes(e)}
                        disabled={!n && !libCosts.includes(e)}
                        title={`${n} card${n !== 1 ? 's' : ''}`}
                        onClick={() => toggleIn(setLibCosts, e)}
                      >
                        {e === R.curveMax ? `${e}+` : e}
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}
              {hasLegend && libTypeOpts.length > 1 && (
                <fieldset className="ws-facet">
                  <legend>Type</legend>
                  {libTypeOpts.map(t => (
                    <label key={t} className="ws-check">
                      <input type="checkbox" checked={!libTypesOff.includes(t)} onChange={() => toggleIn(setLibTypesOff, t)} />
                      <span className="ws-check-label">{t}</span>
                      <span className="ws-check-n">{libTypeCount(t)}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              {hasLegend && ownership && (
                <label className="ws-check ws-switch">
                  <span className="ws-check-label">Only cards I own</span>
                  <input type="checkbox" checked={libOwnedOnly} onChange={e => setLibOwnedOnly(e.target.checked)} />
                </label>
              )}
              {libChipsOn && <button className="btn ghost ws-clear" onClick={clearLibChips}>Clear filters</button>}
            </div>
          </aside>
        )}
        <div className="ws-pool">
          <div className="ws-pool-toolbar">
            {renderLibSearch()}
            {(hasLegend || libStage === 'identity' || bonusStage) && (
              <label className="db-lib-group">
                <span>Group</span>
                <select value={libGroup} onChange={e => chooseLibGroup(e.target.value)}>
                  {Object.entries(GROUPS).map(([k, g]) => <option key={k} value={k}>{g.label}</option>)}
                </select>
              </label>
            )}
            {(hasLegend || libStage === 'identity' || bonusStage) && renderLibSort()}
            <div className="seg ws-view-toggle" role="group" aria-label="Card pool view">
              <button className={libView === 'grid' ? 'active' : ''} aria-pressed={libView === 'grid'} onClick={() => setLibView('grid')}>Cards</button>
              <button className={libView === 'list' ? 'active' : ''} aria-pressed={libView === 'list'} onClick={() => setLibView('list')}>List</button>
            </div>
          </div>
          <div className="ws-pool-head">
            <h2>{champStage ? 'Choose your champion' : bfStage ? 'Battlefields' : hasLegend ? 'Card pool' : 'Legends'} <span className="ws-pool-n">· {libResults.length}{libResults.length !== libPool.length ? ` of ${libPool.length}` : ''} {totalLabel}</span></h2>
            {!isMobile && hasLegend && <span className="ws-pool-hint">Point at a card for Main, Side or Bench · click adds one</span>}
          </div>
          {!libResults.length ? renderLibEmpty()
            : libView === 'list'
              ? <div className="ws-lib-list" {...libSwipe}>{renderGrouped(libResults, renderLibRow, 'ws-lib-group')}</div>
              : <div className={`db-lib-grid${bfStage ? ' bf' : ''}`} onKeyDown={onLibKey} {...libSwipe}>{renderGrouped(libResults, renderLibTile)}</div>}
        </div>
      </div>
    );
  }

  // Over the deck size: which cards to cut first, and why.
  function renderCuts() {
    const over = analysis.mainCount - R.main.max;
    if (over <= 0) return null;
    const bn = active.builds?.nodes ?? [];
    const lists = new Map(bn.map(n => [n.id, nodeList(active, n)]));
    const rates = playRates(bn, lists);
    const coreNode = bn.find(n => n.kind === 'core');
    const picks = cutSuggestions(analysis.mainRows, {
      tags: active.tags, championId: active.championId, costOf,
      share: rates.builds.length > 1 ? new Map(rates.rows.map(r => [r.id, r.share])) : null,
      coreMain: coreNode && !coreLoaded ? lists.get(coreNode.id)?.main : {},
    });
    return (
      <section className="db-cuts" aria-label="Cards to cut">
        <h3>{over} card{over === 1 ? '' : 's'} over — {picks.length ? 'try cutting' : 'nothing stands out'}</h3>
        {picks.length === 0 && <p>Tag cards <b>flex</b> or <b>bad</b>, or add more builds, to get suggestions here.</p>}
        <ul>
          {picks.map(({ card, qty, reasons }) => (
            <li key={card.id}>
              <button className="db-cuts-name" onClick={() => openInfo(card, picks.map(p => p.card.id))} title="Card info">
                <b>{card.name}</b> <span>×{qty}</span>
                <small>{reasons.join(' · ')}</small>
              </button>
              <button className="btn" onClick={() => { splitUndo(); moveCard(card.id, 'main', 'bench'); flashToast(`Moved ${card.name} to bench`, true); }} disabled={(active.bench[card.id] ?? 0) >= deckCap(card)} aria-label={`Move one ${card.name} to the bench`}>Bench</button>
              <button className="btn" onClick={() => { splitUndo(); adjustZone('main', card.id, -1); flashToast(`Cut ${card.name}`, true); }} aria-label={`Cut one ${card.name}`}>Cut</button>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  // ── Workspace layout: the deck as a compact list ───────────────
  // One row per card: cost, name (opens details), tag, need marker, move /
  // tag / art controls on hover, and a −/+ stepper.
  function renderDeckRow({ card, qty, owned }, zone) {
    const tag = active.tags[card.id];
    const chosen = active.championId === card.id;
    const factions = factionsOf(card);
    const color = factions[0] ? `var(--d-${factionKey(factions[0])})` : 'var(--text-3)';
    const have = owned ?? ownedTotal(card, collection, foilCollection);
    const short = ownership ? Math.max(0, qty - have) : 0;
    const cap = deckCap(card);
    const key = `${zone}-${card.id}`;
    return (
      <div
        key={key}
        data-swipe={sel ? undefined : `${zone}|${card.id}`}
        className={`ws-row${sel?.[`${zone}|${card.id}|all`] ? ' picked' : ''}${short ? ' short' : ''}${chosen ? ' chosen' : ''}${drag && drag.from === zone && drag.cardId === card.id ? ' dragging' : ''}`}
        draggable={canDrag && !sel}
        onDragStart={canDrag ? (e) => startDrag(e, { from: zone, cardId: card.id }) : undefined}
        onDragEnd={canDrag ? endDrag : undefined}
      >
        <span className="ws-cost" style={{ '--dc': color }}>{card.attributes?.energy ?? '–'}</span>
        <button className="ws-row-name" aria-pressed={sel ? !!sel[`${zone}|${card.id}|all`] : undefined} onClick={(e) => (sel || e.ctrlKey || e.metaKey ? toggleSel(`${zone}|${card.id}|all`, { zone, id: card.id, n: qty }) : openInfo(card, zoneIds(zone)))} title={`${card.name} — view details`}>
          <span className="ws-row-text">{card.name}</span>
          {chosen && <span className="ws-row-star" title="Chosen champion">★</span>}
          {tag && <span className="ws-row-tag" style={{ '--tc': TAG_COLOR[tag] }}>{tag}</span>}
          {short > 0 && <span className="ws-row-need" title="Copies you don't own yet">need {short}</span>}
        </button>
        <span className="ws-row-actions">
          {renderArtPicker(card, 'row')}
          {zone !== 'main' && <button title="Move one to the main deck" onClick={() => moveCard(card.id, zone, 'main')}>Main</button>}
          {zone !== 'sideboard' && <button title="Move one to the sideboard" onClick={() => moveCard(card.id, zone, 'sideboard')}>Side</button>}
          {zone !== 'bench' && <button title="Move one to the bench" onClick={() => moveCard(card.id, zone, 'bench')}>Bench</button>}
          <select className="db-tag-select" value={tag ?? ''} onChange={(e) => setTag(card.id, e.target.value)} aria-label={`Tag ${card.name}`}>
            <option value="">Tag…</option>
            {TAGS.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </span>
        <span className="ws-stepper">
          <button onClick={() => adjustZone(zone, card.id, -1)} aria-label={`Remove one ${card.name}`}>−</button>
          <b>{qty}</b>
          <button onClick={() => adjustZone(zone, card.id, +1)} disabled={qty >= cap} aria-label={`Add one ${card.name}`}>+</button>
        </span>
      </div>
    );
  }

  function renderWorkspaceDeck() {
    const legend = identityCards[0] ?? null;
    const legendArt = legend && artOf(legend);
    // Main deck grouped by type, in the game's type order, with plural labels.
    const typeLabel = Object.fromEntries(R.statTypes.map(([label, k]) => [k, label]));
    const byType = new Map();
    for (const row of analysis.mainRows) {
      const t = R.typeOf(row.card) ?? 'Other';
      if (!byType.has(t)) byType.set(t, []);
      byType.get(t).push(row);
    }
    const typeGroups = [...byType.entries()]
      .sort((a, b) => (R.typeOrder?.[a[0]] ?? 50) - (R.typeOrder?.[b[0]] ?? 50))
      .map(([t, rows]) => ({ t, label: typeLabel[t] ?? t, rows, n: rows.reduce((k, r) => k + r.qty, 0) }));
    const mainMeter = meters.find(m => m.key === 'main');
    const others = meters.filter(m => m.key !== 'main');
    // Plain-language "what's left", from the counted zones and failing checks.
    const issues = [];
    const left = R.main.min - analysis.mainCount;
    if (left > 0 && !coreLoaded) issues.push(`${left} more card${left === 1 ? '' : 's'} to reach ${R.main.min}`);
    if (analysis.mainCount > R.main.max) issues.push(`${analysis.mainCount - R.main.max} over the ${R.main.max}-card limit`);
    if (R.hasBattlefields && !coreLoaded && analysis.battlefieldCount < R.battlefieldTarget) issues.push(`${R.battlefieldTarget - analysis.battlefieldCount} battlefield${R.battlefieldTarget - analysis.battlefieldCount === 1 ? '' : 's'} to choose`);
    if (R.hasRunes && !coreLoaded && analysis.runeCount !== R.runeTarget) issues.push(`runes at ${analysis.runeCount}/${R.runeTarget}`);
    for (const row of checkChips) if (!row.ok) issues.push(row.label.charAt(0).toLowerCase() + row.label.slice(1));
    const zoneSection = (zone, title, count, rows, empty, extra) => (
      <section className={`ws-zone${dropClass(zone)}`} {...dropProps(zone)} data-zone-id={zone === 'sideboard' ? 'sb' : zone} data-drop-label={title} aria-label={title}>
        <h3 className="ws-zone-head"><span>{title}</span><span className="ws-zone-n">{count}</span></h3>
        {extra}
        {rows.length ? rows : <p className="ws-zone-empty">{empty}</p>}
      </section>
    );
    return (
      <>
        <div className="ws-deck-head">
          <button className="ws-legend-thumb" onClick={() => legend && onOpenModal?.(legendArt)} disabled={!legend} title={legend ? 'View legend' : 'No legend yet'}>
            {legendArt?.media?.image_url ? <img src={legendArt.media.image_url} alt="" /> : <span>?</span>}
          </button>
          <div className="ws-deck-id">
            <div className="ws-deck-name">{active.name}</div>
            <div className="ws-deck-sub">
              {legend ? identityCards.map(c => c.name).join(' · ') : 'No legend yet'}
              {champion ? <> · {champion.name}</> : null}
            </div>
            <div className="ws-deck-links">
              <button onClick={() => { setView('build'); goStep('identity'); }}>{multi ? 'Legends' : 'Legend'}</button>
              {R.hasChampion && <button onClick={() => { setView('build'); goStep('champion'); }}>Champion</button>}
              {R.hasBattlefields && <button onClick={() => { setView('build'); goStep('battlefields'); }}>Battlefields</button>}
            </div>
          </div>
        </div>

        {mainMeter && (
          <div className="ws-progress">
            <div className="ws-progress-top"><span>Main deck</span><span><b>{mainMeter.n}</b> / {mainMeter.target}</span></div>
            <div className={`ws-progress-track ${mainMeter.state}`}><span style={{ width: `${mainMeter.pct}%` }} /></div>
            <div className="ws-progress-others">
              {others.map(m => <span key={m.key} className={m.state}>{m.label} {m.n}/{m.target}</span>)}
            </div>
          </div>
        )}
        {issues.length > 0
          ? <div className="ws-issues" role="status"><b>{coreLoaded ? 'Fix:' : 'To finish:'}</b> {issues.join(' · ')}</div>
          : coreLoaded
            ? <div className="ws-issues core" role="status">Core package — deck size and requirements aren't checked.</div>
            : <div className="ws-issues ok" role="status">Deck is complete and legal.</div>}

        {renderCuts()}

        <div className="seg ws-deck-tabs" role="tablist" aria-label="Deck view">
          <button role="tab" aria-selected={deckView === 'list'} className={deckView === 'list' ? 'active' : ''} onClick={() => { setDeckView('list'); setSel(null); }}>List</button>
          <button role="tab" aria-selected={deckView === 'visual'} className={deckView === 'visual' ? 'active' : ''} onClick={() => { setDeckView('visual'); setSel(null); }}>Visual</button>
        </div>
        {renderSelectToggle()}

        {deckView === 'visual' ? renderClassicZones() : (
          <>
            {zoneSection('main', 'Main deck', `${analysis.mainCount} / ${R.main.min === R.main.max ? R.main.max : `${R.main.min}–${R.main.max}`}`,
              typeGroups.map(g => (
                <div key={g.t} className="ws-type-group">
                  <h4>{g.label} <span>{g.n}</span></h4>
                  {g.rows.map(r => renderDeckRow(r, 'main'))}
                </div>
              )),
              R.stepCopy.mainEmpty)}
            {R.hasBattlefields && analysis.battlefieldRows.length > 0 && zoneSection('main', 'Battlefields', `${analysis.battlefieldCount} / ${R.battlefieldTarget}`,
              analysis.battlefieldRows.map(r => renderDeckRow(r, 'main')), '')}
            {R.hasRunes && (
              <section className="ws-zone" aria-label="Rune deck" data-zone-id="runes">
                <h3 className="ws-zone-head"><span>Rune deck</span><span className="ws-zone-n">{analysis.runeCount} / {R.runeTarget}</span></h3>
                {renderRuneDeck()}
              </section>
            )}
            {zoneSection('sideboard', 'Sideboard', `${analysis.sideboardCount} / ${R.sideboardMax}`,
              analysis.sideboardRows.map(r => renderDeckRow(r, 'sideboard')), 'Drag cards here, or use a row\'s Side button.')}
            {zoneSection('bench', 'Bench', `${sumQty(active.bench)}`,
              analysis.benchRows.map(r => renderDeckRow(r, 'bench')), 'Park cards you\'re considering here.')}
          </>
        )}
        {renderExportBlock()}
      </>
    );
  }


  function renderSelectToggle() {
    if (!analysis.mainCount && !analysis.sideboardCount && !sumQty(active.bench)) return null;
    return (
      <button className={`btn db-select-toggle${sel ? ' active' : ''}`} aria-pressed={!!sel} onClick={() => { setSel(sel ? null : {}); setPicked(null); }}
        title="Move, tag or remove several cards at once (or Ctrl-click a card)">
        {sel ? 'Done selecting' : 'Select cards'}
      </button>
    );
  }

  // ── Deck panel pieces shared by both layouts ───────────────────
  // Rune deck rows (art picker + stepper per domain).
  function renderRuneDeck() {
    if (!analysis.legend) return <div className="db-zone-empty">Add a legend to set up runes.</div>;
    return (
      <div className="db-rune-deck">
        {[...new Set([...R.identityFactions(analysis.legend), ...Object.keys(active.runes)])].map(dm => {
          const rune = runeCardFor(dm);
          const runeArt = rune && artOf(rune);
          const custom = rune && active.arts[rune.id];
          return (
          <div key={dm} className="db-rune-row">
            {rune && (
              <span className="db-rune-thumb">
                <button className="db-rune-img" onClick={() => onOpenModal?.(runeArt)} title={`${rune.name} — ${printingLabel(runeArt)}`}>
                  {runeArt.media?.image_url
                    ? <img src={runeArt.media.image_url} alt={rune.name} loading="lazy" />
                    : <span className="db-rune-dot" style={{ background: `var(--d-${dm.toLowerCase()})` }} />}
                </button>
                {renderArtPicker(rune, 'rune')}
              </span>
            )}
            <span className="db-rune-info">
              <span className="db-rune-name" style={{ color: `var(--d-${dm.toLowerCase()})` }}>
                {!rune && <span className="db-rune-dot" style={{ background: `var(--d-${dm.toLowerCase()})` }} />}{dm}
              </span>
              {rune && <span className="db-rune-art-label">{custom ? printingLabel(runeArt) : `${printingLabel(runeArt)} art`}</span>}
            </span>
            <div className="stepper">
              <button onClick={() => adjustRune(dm, -1)} disabled={!active.runes[dm]}>−</button>
              <span className="val">{active.runes[dm] ?? 0}</span>
              <button onClick={() => adjustRune(dm, 1)}>+</button>
            </div>
          </div>
          );
        })}
        <button className="btn ghost" style={{ marginTop: 4 }} onClick={resetRunesFromLegend}>↻ Reset from legend</button>
      </div>
    );
  }

  // Classic deck sections: every copy as a card image, grouped by zone.
  function renderClassicZones() {
    return (
      <>
      {!ws && renderSelectToggle()}
      {/* Deck list, grouped by zone — each section collapsible, each a drop target */}
      <div className={`db-line-group${dropClass('main')}`} {...dropProps('main')} data-drop-label="Main deck">
        {zoneHead('main', 'Main Deck',
          <span className={`db-section-count${analysis.mainCount > R.main.max ? ' over' : ''}`}>
            {analysis.mainCount} / {R.main.min === R.main.max ? R.main.max : `${R.main.min}–${R.main.max}`}
          </span>)}
        {!collapsed.main && analysis.mainRows.length > 0 && (
          <div className="db-panel-curve">
            <span className="db-panel-curve-label">
              <small>{R.costLabel}</small>
              <b>{stats.avgEnergy.toFixed(1)}</b>
              <small>average</small>
            </span>
            <div className="db-panel-curve-bars" title={`${R.costLabel} curve`}>
              {stats.curve.map((n, e) => (
                <div key={e} className="db-panel-curve-col">
                  <span className="db-panel-curve-n">{n || ''}</span>
                  <span className="db-panel-curve-track"><span style={{ height: `${(n / stats.maxCurve) * 100}%` }} /></span>
                  <span className="db-panel-curve-x">{e === R.curveMax ? `${e}+` : e}</span>
                </div>
              ))}
            </div>
            <span className="db-panel-curve-types">
              {R.statTypes.filter(([, k]) => stats.types[k] > 0).map(([label, k]) => (
                <span key={k}><b>{stats.types[k]}</b>{label}</span>
              ))}
            </span>
          </div>
        )}
        {!collapsed.main && (analysis.mainRows.length
          ? <div className="db-mini-grid">{renderZoneTiles(analysis.mainRows, 'main')}</div>
          : <div className="db-zone-empty">{R.stepCopy.mainEmpty}</div>)}
      </div>

      {analysis.battlefieldRows.length > 0 && (
        <div className={`db-line-group${dropClass('main')}`} {...dropProps('main')} data-drop-label="Battlefields">
          {zoneHead('battlefields', 'Battlefields',
            <span className="db-section-count">{analysis.battlefieldRows.reduce((n, r) => n + r.qty, 0)}</span>)}
          {!collapsed.battlefields && <div className="db-mini-grid">{renderZoneTiles(analysis.battlefieldRows, 'main')}</div>}
        </div>
      )}

      {R.hasRunes && <div className="db-line-group" data-zone-id="runes">
        {zoneHead('runes', 'Rune Deck',
          <span className={`db-section-count${analysis.runeCount > R.runeTarget ? ' over' : ''}`}>{analysis.runeCount} / {R.runeTarget}</span>)}
        {!collapsed.runes && (!analysis.legend ? (
          <div className="db-zone-empty">Add a legend to set up runes.</div>
        ) : (
          renderRuneDeck()
        ))}
      </div>}

      <div className={`db-line-group${dropClass('sideboard')}`} {...dropProps('sideboard')} data-zone-id="sb" data-drop-label="Sideboard">
        {zoneHead('sideboard', 'Sideboard',
          <span className={`db-section-count${analysis.sideboardCount > R.sideboardMax ? ' over' : ''}`}>{analysis.sideboardCount} / {R.sideboardMax}</span>)}
        {!collapsed.sideboard && (analysis.sideboardRows.length
          ? <div className="db-mini-grid">{renderZoneTiles(analysis.sideboardRows, 'sideboard')}</div>
          : <div className="db-zone-empty">Empty — drag cards here, or use a card's <b>SB</b> button (max {R.sideboardMax}).</div>)}
      </div>

      <div className={`db-line-group${dropClass('bench')}`} {...dropProps('bench')} data-drop-label="Bench">
        {zoneHead('bench', 'Bench',
          <span className="db-section-count">{sumQty(active.bench)}</span>)}
        {!collapsed.bench && (analysis.benchRows.length
          ? <div className="db-mini-grid">{renderZoneTiles(analysis.benchRows, 'bench')}</div>
          : <div className="db-zone-empty">Empty — drag cards here to park them, or use a card's <b>B</b> button.</div>)}
      </div>
      </>
    );
  }

  function renderExportBlock() {
    return (
      <div className="db-panel-export">
        <button className="btn primary" onClick={copyDecklist}>{copied ? '✓ Copied' : 'Copy decklist'}</button>
        <button className="btn" onClick={exportImage} disabled={imgBusy}>{imgBusy ? 'Generating…' : 'Export image'}</button>
        <label className="db-export-style">
          <span>Image style</span>
          <select value={imgStyle} onChange={e => chooseImgStyle(e.target.value)}>
            <option value="showcase">Showcase</option>
            <option value="vivid">Vivid (glow &amp; foil)</option>
            <option value="material">Material</option>
          </select>
        </label>
        <label className="db-export-opt" title="Also draw the bench on the exported image">
          <input type="checkbox" checked={imgBench} onChange={e => setImgBench(e.target.checked)} />
          <span>Include bench</span>
        </label>
      </div>
    );
  }

  function renderSection(title, count, target, children) {
    const over = target != null && count > target;
    return (
      <div className="db-section">
        <div className="db-section-head">
          <span>{title}</span>
          {count != null && (
            <span className={`db-section-count${over ? ' over' : ''}`}>
              {count}{target != null ? ` / ${target}` : ''}
            </span>
          )}
        </div>
        {children}
      </div>
    );
  }

  function renderSidingPlan(plan) {
    const opp = cardById.get(plan.oppLegendId);
    const outTotal = sumQty(plan.out);
    const inTotal = sumQty(plan.in);
    const balanced = outTotal === inTotal;
    const outRows = Object.entries(plan.out).map(([id, q]) => ({ card: cardById.get(id), q })).filter(r => r.card);
    const inRows = Object.entries(plan.in).map(([id, q]) => ({ card: cardById.get(id), q })).filter(r => r.card);

    const sideCol = (label, side, rows, options, availOf) => (
      <div className="db-siding-col">
        <div className={`db-siding-col-head ${side}`}>{label}</div>
        <select
          className="db-champ-select"
          value=""
          onChange={e => { if (e.target.value) { adjustSiding(plan.id, side, e.target.value, 1); e.target.value = ''; } }}
        >
          <option value="">{side === 'out' ? '+ card from main deck…' : '+ card from sideboard…'}</option>
          {options.map(({ card }) => <option key={card.id} value={card.id}>{card.name}</option>)}
        </select>
        {rows.length ? rows.map(({ card, q }) => (
          <div key={card.id} className={`db-siding-row ${side}`}>
            <span className="db-siding-name" title={card.name}>{card.name}</span>
            <div className="stepper">
              <button onClick={() => adjustSiding(plan.id, side, card.id, -1)}>−</button>
              <span className="val">{q}</span>
              <button onClick={() => adjustSiding(plan.id, side, card.id, 1)} disabled={q >= availOf(card.id)}>+</button>
            </div>
          </div>
        )) : <div className="db-siding-empty">— none —</div>}
      </div>
    );

    return (
      <div key={plan.id} className="db-siding-plan">
        <div className="db-siding-head">
          <button className="db-match-thumb" onClick={() => opp && onOpenModal?.(opp)} title={opp?.name}>
            {opp?.media?.image_url ? <img src={opp.media.image_url} alt="" loading="lazy" /> : null}
          </button>
          <span className="db-siding-opp">vs {opp?.name ?? 'Unknown legend'}</span>
          {active.builds?.activeId && (
            <button
              className={`db-siding-scope${plan.buildId ? ' own' : ''}`}
              onClick={() => toggleSidingScope(plan)}
              title={plan.buildId ? 'Only for this build — click to share with every build' : 'Shared by every build — click to keep it to this build'}
            >
              {plan.buildId ? buildName(plan.buildId) ?? 'This build' : 'All builds'}
            </button>
          )}
          <span className={`db-siding-balance ${balanced ? 'ok' : 'warn'}`}>−{outTotal} / +{inTotal} {balanced ? '✓' : '⚠'}</span>
          <button className="db-match-del" onClick={() => deleteSidingPlan(plan.id)} title="Delete plan">×</button>
        </div>
        {renderOppNote(plan.oppLegendId)}
        <div className="db-siding-cols">
          {sideCol('Side out', 'out', outRows, analysis.mainRows, id => active.main[id] ?? 0)}
          {sideCol('Side in', 'in', inRows, analysis.sideboardRows, id => active.sideboard[id] ?? 0)}
        </div>
      </div>
    );
  }

  // ── deck gallery (landing view — legend art + New deck) ───────
  function renderGallery() {
    if (planning && decks.length > 1) {
      return (
        <DeckPlanner
          wants={decks.map(d => { const nd = normalizeDeck(d, cardById); return deckWants(nd, identityIds(nd)); })}
          cardById={cardById}
          ownership={ownership}
          ownedOf={(id) => (ownership && cardById.has(id) ? ownedTotal(cardById.get(id), collection, foilCollection) : 0)}
          priceOf={(id) => (cardById.has(id) ? unitPrice(cardById.get(id), prices) : null)}
          onOpenCard={(card) => onOpenModal?.(card)}
          onBack={() => setPlanning(false)}
        />
      );
    }
    const sorts = GALLERY_SORTS.filter(([id]) => ownership || id !== 'need');
    const sortBy = sorts.some(([id]) => id === gallerySort) ? gallerySort : 'recent';
    const q = galleryQ.toLowerCase().trim();
    // Records with a few games rank above one lucky win.
    const rank = (r) => (r.n >= 3 ? 1 + r.w / r.n : r.n ? r.w / r.n / 2 : -1);
    const compare = {
      recent: (a, b) => (b.d.updatedAt ?? 0) - (a.d.updatedAt ?? 0),
      played: (a, b) => (b.r.last ?? 0) - (a.r.last ?? 0),
      record: (a, b) => rank(b.r) - rank(a.r) || b.r.n - a.r.n,
      name: (a, b) => (a.d.name ?? '').localeCompare(b.d.name ?? ''),
      // Decks you can already make first, then the cheapest to finish.
      need: (a, b) => (a.need?.cost ?? 0) - (b.need?.cost ?? 0) || (a.need?.cards ?? 0) - (b.need?.cards ?? 0),
    }[sortBy];
    const galleryDecks = decks.map(d => {
      const nd = normalizeDeck(d, cardById);
      return { d, nd, r: deckRecord(d), need: shortfall(nd, identityIds(nd)) };
    }).filter(({ d, nd }) => !q || (d.name ?? '').toLowerCase().includes(q)
      || identityIds(nd).some(id => { const c = cardById.get(id); return c && (c.name.toLowerCase().includes(q) || (c.tags ?? []).some(t => t.toLowerCase().includes(q))); }))
      .sort(compare);
    return (
      <div className="db-gallery">
        <div className="db-gallery-head">
          <h2 className="db-gallery-title">Your Decks</h2>
          <div className="db-gallery-actions">
            <button
              className={`btn db-io-toggle${importOpen ? ' active' : ''}`}
              onClick={() => setImportOpen(o => !o)}
              title="Import a decklist from text"
            >
              Import
            </button>
            {decks.length > 5 && (
              <input className="db-gallery-search" type="search" value={galleryQ} onChange={e => setGalleryQ(e.target.value)} placeholder="Find a deck or legend…" aria-label="Find a deck" />
            )}
            {decks.length > 1 && (<>
              <label className="db-gallery-sort"><span>Sort</span>
                <select value={sortBy} onChange={e => setGallerySort(e.target.value)}>
                  {sorts.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <button className="btn" onClick={() => setPlanning(true)} title="One buy list for several decks, and which cards they share">Plan decks</button>
            </>)}
            <button className="btn primary" onClick={() => { createDeck(); resetLibFilters(); }}>+ New deck</button>
          </div>
        </div>

        {importOpen && (
          <div className="db-import">
            <textarea
              className="deck-textarea db-import-text"
              value={importText}
              onChange={e => setImportText(e.target.value)}
              placeholder={R.importPlaceholder}
              spellCheck={false}
            />
            {shareCode && (
              <div className="db-import-report">
                {!sharedPreview ? <span>Reading link…</span>
                  : !sharedPreview.payload || sharedPreview.payload.g !== game.id
                    ? <span className="db-import-miss">That share link isn't a {game.label} deck this app can read.</span>
                    : sharedPreview.payload.kind === 'build-tree'
                      ? <span className="db-import-ok">Build tree: {String(sharedPreview.payload.n)} · {sharedPreview.payload.nodes.filter(n => n?.kind === 'build').length} builds</span>
                    : <span className="db-import-ok">Shared deck: {sharedPreview.payload.n} · {Object.values(sharedPreview.payload.m).reduce((a, b) => a + b, 0)} cards</span>}
              </div>
            )}
            {importPreview && (
              <div className="db-import-report">
                <span className="db-import-ok">{importPreview.matchedCount} matched</span>
                {importPreview.unknown.length > 0 && (
                  <span className="db-import-miss" title={importPreview.unknown.map(u => `${u.quantity} ${u.name}`).join('\n')}>
                    {importPreview.unknown.length} unmatched
                  </span>
                )}
              </div>
            )}
            <div className="deck-btns">
              <button
                className="btn primary"
                onClick={() => {
                  if (shareCode) { if (sharedPreview?.payload?.g === game.id && openShared(sharedPreview.payload)) { setImportText(''); setImportOpen(false); } }
                  else importDeck();
                }}
                disabled={shareCode ? !(sharedPreview?.payload?.g === game.id) : (!importPreview || importPreview.matchedCount === 0)}
              >
                Import as new deck
              </button>
              <label className="btn">
                Open a file…
                <input type="file" accept=".json,.txt,application/json,text/plain" className="db-file" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f); }} />
              </label>
              <button className="btn ghost" onClick={() => { setImportText(''); setImportOpen(false); }}>Cancel</button>
            </div>
          </div>
        )}

        {decks.length === 0 ? (
          <div className="db-gallery-empty">No decks yet — click <b>+ New deck</b> to build one.</div>
        ) : (
          <div className="db-gallery-grid">
            {galleryDecks.map(({ d, nd, r, need }) => {
              const idCards = identityIds(nd).map(id => cardById.get(id)).filter(Boolean);
              const legend = idCards[0] ?? null;
              const champ = R.hasChampion && nd.championId ? cardById.get(nd.championId) : null;
              const count = countMain(nd.main, cardById);
              // Gallery art follows the deck's chosen legend printing.
              const legendArt = legend && (cardById.get(nd.arts?.[legend.id]) ?? legend);
              const identityText = idCards.length ? idCards.map(c => c.name).join(' · ') : 'No legend yet';
              const factions = [...new Set(idCards.flatMap(c => R.identityFactions(c)))];
              const full = count >= R.main.min && count <= R.main.max;
              const pct = Math.min(100, (count / R.main.max) * 100);
              const battlefields = Object.entries(nd.main).reduce((n, [id, k]) => n + (R.hasBattlefields && cardById.get(id)?.classification?.type === 'Battlefield' ? k : 0), 0);
              const legal = full && idCards.length >= R.identity.max
                && (!R.hasRunes || sumQty(nd.runes) === R.runeTarget) && (!R.hasBattlefields || battlefields === R.battlefieldTarget);
              const status = nd.builds?.nodes.find(n => n.id === nd.builds.activeId)?.kind === 'core' ? ['core', 'Core loaded']
                : !legal ? ['todo', 'In progress']
                : need?.cards ? ['short', `${need.cards} card${need.cards === 1 ? '' : 's'} short`]
                : ['ready', need ? '✓ Ready' : '✓ Complete'];
              return (
                <button
                  key={d.id}
                  className="db-gallery-card"
                  onClick={() => { setActiveId(d.id); resetLibFilters(); }}
                  title={`Open ${d.name}`}
                >
                  <span className="db-gallery-art">
                    {legendArt?.media?.image_url
                      ? <img src={legendArt.media.image_url} alt={legend.name} loading="lazy" />
                      : <span className="db-gallery-ph">No legend yet</span>}
                    <span className={`db-gallery-status ${status[0]}`}>{status[1]}</span>
                    {factions.length > 0 && (
                      <span className="db-gallery-domains">
                        {factions.map(f => (
                          <span key={f} className="db-gallery-domain" style={{ '--dc': `var(--d-${factionKey(f)})` }}>{f}</span>
                        ))}
                      </span>
                    )}
                  </span>
                  <span className="db-gallery-info">
                    <span className="db-gallery-name">{d.name}</span>
                    <span className="db-gallery-sub">{identityText}{champ ? ` · ${champ.name}` : ''}</span>
                    <span className={`db-gallery-progress${full ? ' ok' : count > R.main.max ? ' over' : ''}`}>
                      <span className="db-gallery-bar"><span style={{ width: `${pct}%` }} /></span>
                      <span className="db-gallery-n">{count}/{R.main.max}</span>
                    </span>
                    <span className="db-gallery-record">
                      {r.n ? <><b>{r.w}–{r.l}</b> · played {new Date(r.last).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</> : 'No games logged'}
                    </span>
                    {need?.cards > 0 && count > 0 && (
                      <span className="db-gallery-need" title={`${need.cards} card${need.cards === 1 ? '' : 's'} short of your collection`}>
                        Need {need.cards} · {fmt$(need.cost)}{need.unpriced ? '+' : ''}
                      </span>
                    )}
                    <span className="db-gallery-date">Edited {fmtLogTime(d.updatedAt ?? Date.now())}{canShare && d.shared ? ' · Shared with friends' : ''}</span>
                  </span>
                </button>
              );
            })}
            {q && !galleryDecks.length && <p className="db-gallery-none">No deck matches “{galleryQ}”.</p>}
            <button className="db-gallery-card db-gallery-new" onClick={() => { createDeck(); resetLibFilters(); }}>
              <span className="db-gallery-new-plus">+</span>
              <span>New deck</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  if (!active) return renderGallery();

  // Health bar: every requirement on one line, each a shortcut to fixing it.
  function jumpTo(key) {
    setView('build');
    const step = { main: 'cards', battlefields: 'battlefields', legend: 'identity', champion: 'champion' }[key];
    if (step) {
      goStep(step);
      setMobilePane(key === 'main' && analysis.mainCount > R.main.max ? 'deck' : 'cards');
      return;
    }
    setMobilePane('deck');
    setCollapsed(c => ({ ...c, runes: false, sideboard: false }));
    setTimeout(() => document.querySelector(`.db-deck-panel [data-zone-id="${key}"]`)
      ?.scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' }), 60);
  }
  const health = [
    ...checkChips.filter(r => !r.ok || r.warn).map(r => ({ key: r.key, label: r.label, state: r.over || r.warn ? 'over' : 'todo' })),
    ...meters.map(m => ({ key: m.key, label: m.label, n: `${m.n}/${m.target}`, state: m.key === 'sb' && m.state !== 'over' ? 'info' : m.state })),
  ];
  const goTo = (v, pane) => { setView(v); if (pane) setMobilePane(pane); setPicked(null); setSel(null); document.querySelector('.db-wrap')?.scrollIntoView({ block: 'start' }); };
  const navNow = view === 'build' ? mobilePane : view;
  // Every list that can be compared: what's loaded, builds, their saved
  // versions, then the other decks and their builds.
  const compareSources = () => {
    const out = [{ id: 'now', group: 'This deck', name: loadedNode ? `${loadedNode.name} (loaded)` : active.name, list: active }];
    const addNodes = (d, group, skip) => {
      for (const n of d.builds?.nodes ?? []) {
        if (n.kind === 'note' || n.id === skip) continue;
        out.push({ id: `${d.id}|${n.id}`, group, name: n.name || 'Untitled build', list: nodeList(d, n) });
      }
    };
    addNodes(active, 'This deck', active.builds?.activeId);
    for (const n of active.builds?.nodes ?? []) {
      for (const v of [...(n.history ?? [])].reverse()) out.push({ id: `v|${n.id}|${v.id}`, group: 'Saved versions', name: `${n.name} · ${v.label || fmtLogTime(v.ts)}`, list: v.list });
    }
    for (const d of decks) {
      if (d.id === active.id) continue;
      const nd = normalizeDeck(d, cardById);
      out.push({ id: d.id, group: d.name || 'Untitled deck', name: `${d.name || 'Untitled deck'} (current list)`, list: nd });
      addNodes(nd, d.name || 'Untitled deck', nd.builds?.activeId);
    }
    return out;
  };
  const practicePlans = visibleSiding.filter(p => sumQty(p.out) + sumQty(p.in) > 0);
  const sideItems = active.builds ? [
    { label: 'Copy build tree link', hint: 'Every build', onSelect: shareTree },
    { label: 'Save build tree as a file', onSelect: saveTreeFile },
  ] : [];

  // Phones: action bar for the tapped deck tile (cleared once that card
  // leaves the zone).
  const pickedCard = picked ? cardById.get(picked.cardId) : null;
  const pickedQty = picked ? (active[picked.zone]?.[picked.cardId] ?? 0) : 0;
  const pickedLive = isMobile && !sel && view === 'build' && mobilePane === 'deck' && pickedCard && pickedQty > 0;

  return (
    <div
      className={`db-wrap layout-${layout} view-${view} m-pane-${mobilePane}${sel ? ' selecting' : ''}${libCols ? ' lib-cols' : ''}${deckCols ? ' deck-cols' : ''}${drag ? ` is-dragging drag-from-${drag.from === 'library' ? 'library' : 'deck'}` : ''}`}
      style={{ ...(libCols ? { '--lib-cols': libCols, '--bf-cols': Math.max(1, Math.round(libCols / 2)) } : {}), ...(deckCols ? { '--deck-cols': deckCols } : {}) }}
    >
      {/* ── Builder ── */}
      <div className="db-editor">
        <div className="db-editor-head">
          {/* Row 1: back · name (+ loaded build) · deck actions */}
          <div className="db-titlebar">
            <button className="db-back" onClick={() => { setActiveId(null); resetLibFilters(); }} title="Back to your decks" aria-label="Back to your decks">
              <span aria-hidden="true">‹</span><span className="db-back-label">Decks</span>
            </button>
            <div className="db-title">
              <input
                className="db-name-input"
                value={active.name}
                aria-label="Deck name"
                onChange={e => mutate(active.id, d => ({ ...d, name: e.target.value }))}
              />
              {active.builds && (
                <label className="db-build-chip" title="Hot-swap which build is loaded">
                  <span className="db-build-chip-k">Build</span>
                  <select value={active.builds.activeId ?? ''} onChange={(e) => switchBuild(e.target.value)} aria-label="Loaded build">
                    {!active.builds.activeId && <option value="">Unsaved list</option>}
                    {active.builds.nodes.filter(n => n.kind !== 'note').map(n => (
                      <option key={n.id} value={n.id}>{n.kind === 'core' ? `${n.name} (core)` : n.name}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <div className="db-head-actions">
              {activeEvent && (
                <button className="db-event-pill" onClick={() => { setView('details'); }} title={`${activeEvent.name} is running — matches you log count as rounds`}>
                  <span className="db-event-dot" aria-hidden="true" />{activeEvent.name} · R{eventRecord(activeEvent.id).n + 1}
                </button>
              )}
              <span className="db-undo-group">
                <button className="db-icon-btn" onClick={undoDeck} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
                <button className="db-icon-btn" onClick={redoDeck} disabled={!canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">↷</button>
              </span>
              {R.openOnline && (
                <button className="btn ghost db-online-btn" onClick={() => openOnline(active, active.name)} title={`View this deck on ${R.openOnline.site} — opens your browser`}>
                  {R.openOnline.label} <span aria-hidden="true">↗</span>
                </button>
              )}
              {R.playtest && (
                <button className="btn ghost" onClick={() => setPlaytest({ list: active, name: active.name })} title="Draw sample hands and see the odds">Playtest</button>
              )}
              {canShare && (
                <button
                  className={`btn ghost db-share${active.shared ? ' on' : ''}`}
                  aria-pressed={!!active.shared}
                  onClick={() => mutate(active.id, d => ({ ...d, shared: !d.shared, sharedAt: d.shared ? d.sharedAt : Date.now() }))}
                  title={active.shared ? 'Your friends can see and copy this deck. Click to stop sharing.' : 'Let your friends see and copy this deck'}
                >
                  {active.shared ? '✓ Shared' : 'Share'}
                </button>
              )}
              <button className="btn" onClick={() => setTracker(true)} title="Score, turns and a clock for a live game">Match</button>
              <OverflowMenu
                label="More deck actions"
                items={[
                  loadedNode?.kind === 'build' && { label: `Tag "${loadedNode.name}" as core`, hint: 'Main branch', onSelect: () => mutate(active.id, d => ({ ...d, builds: promoteToCore(d.builds, d.builds.activeId) })) },
                  { label: 'Copy share link', hint: 'Web builder', onSelect: () => shareList(active, active.name, active.notes) },
                  ...sideItems,
                  'divider',
                  { label: 'Compare two lists…', onSelect: () => setComparing(true) },
                  { label: 'Tournament mode', onSelect: () => setTournament(true) },
                  { label: 'Duplicate deck', onSelect: () => duplicateDeck(active) },
                  ownership && { label: 'Jump to…', hint: 'Ctrl K', onSelect: () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })) },
                  'divider',
                  { label: 'Delete deck…', danger: true, onSelect: () => deleteDeck(active.id) },
                ]}
              />
            </div>
          </div>
          {/* Row 2: view tabs · builder style */}
          <div className="db-tabbar">
            <div className="db-tabs" role="tablist" aria-label="Deck view">
              {[
                ['build', 'Build', null],
                ['builds', 'Builds', active.builds ? active.builds.nodes.filter(n => n.kind !== 'note').length : null],
                ['stats', 'Card Stats', null],
                ['matchups', 'Matchups', active.matches?.length || null],
                ['details', 'Details', null],
              ].map(([id, label, n]) => (
                <button key={id} role="tab" aria-selected={view === id} className={`db-tab${view === id ? ' active' : ''}`} onClick={() => { setView(id); setSel(null); }}>
                  {label}{n != null && <span className="db-tab-n">{n}</span>}
                </button>
              ))}
            </div>
            {view === 'build' && !isMobile && (
              <div className="db-size" role="group" aria-label="Cards per row">
                <span className="db-size-k">Per row</span>
                <label title="Cards per row in the card library — double-click to reset">
                  <span>Library</span>
                  <input type="range" min="3" max="14" step="1" value={libCols ?? 8}
                    onChange={e => setLibCols(+e.target.value)} onDoubleClick={() => setLibCols(null)} aria-label="Library cards per row" />
                  <b>{libCols ?? 'Auto'}</b>
                </label>
                {!ws && (
                  <label title="Cards per row in the deck — double-click to reset">
                    <span>Deck</span>
                    <input type="range" min="4" max="16" step="1" value={deckCols ?? 10}
                      onChange={e => setDeckCols(+e.target.value)} onDoubleClick={() => setDeckCols(null)} aria-label="Deck cards per row" />
                    <b>{deckCols ?? 10}</b>
                  </label>
                )}
              </div>
            )}
            {view === 'build' && (
              <div className="db-layout-switch" role="group" aria-label="Builder style">
                {DECK_LAYOUTS.map(l => (
                  <button key={l.id} className={layout === l.id ? 'active' : ''} aria-pressed={layout === l.id} title={l.blurb} onClick={() => chooseLayout(l.id)}>{l.name}</button>
                ))}
              </div>
            )}
          </div>
        </div>

          {/* What the deck still needs, always in view while building */}
          {view === 'build' && (
            <nav className="db-health" aria-label="Deck health">
              {coreLoaded && <span className="db-health-core">Core</span>}
              {health.map(h => (
                <button key={h.key} className={h.state} onClick={() => jumpTo(h.key)} title={h.state === 'todo' ? 'Not finished — go to it' : h.state === 'over' ? 'Needs fixing — go to it' : 'Go to it'}>
                  <span>{h.label}</span>{h.n && <b>{h.n}</b>}
                  <i aria-hidden="true">{h.state === 'ok' ? '✓' : h.state === 'over' ? '✕' : h.state === 'todo' ? '!' : ''}</i>
                  <span className="cs-sr">{{ ok: 'done', over: 'needs fixing', todo: 'not finished' }[h.state] ?? ''}</span>
                </button>
              ))}
            </nav>
          )}

          {view === 'build' ? (
            /* ── Card library: step 1 pick a legend, step 2 add cards ── */
            <div className="db-library">
              {drag && drag.from !== 'library' && (
                <div className="db-remove-drop" aria-hidden="true"><span>🗑 Drop here to remove</span></div>
              )}
              {/* Step bar — every step can be revisited once the identity is set */}
              <div className="db-stepbar">
              <ol className="db-steps">
                {steps.map((st, i) => (
                  <li key={st.id}>
                    <button
                      className={`db-step${st.id === libStage ? ' current' : ''}${st.done ? ' done' : ''}`}
                      disabled={i > 0 && !identityComplete}
                      onClick={() => goStep(st.id)}
                    >
                      <span className="db-step-n">{st.done ? '✓' : i + 1}</span>
                      <span className="db-step-label">{st.label}</span>
                      {st.sub && <span className="db-step-sub">{st.sub}</span>}
                    </button>
                  </li>
                ))}
              </ol>
              {identityComplete && nextStep && (
                <button className={`btn db-step-next${steps[stepIndex]?.done ? ' primary' : ' ghost'}`} onClick={() => goStep(nextStep.id)}>
                  {champStage && !active.championId ? 'Skip' : 'Next'}: {nextStep.label} →
                </button>
              )}
              </div>
              <div className="db-lib-step">
                {bonusStage ? (
                  <>Choose {BL.count} legends in addition to your starting legend — any domain, no two with the same name.</>
                ) : champStage ? (
                  <>Choose your chosen champion — {/^[aeiou]/i.test(championNames[0] ?? '') ? 'an' : 'a'} {championNames.join(' / ') || 'matching'} champion unit. It goes in your main deck.</>
                ) : bfStage ? (
                  <>{R.stepCopy.battlefields}</>
                ) : hasLegend ? (
                  <>
                    {R.stepCopy.addCards}
                    <span className="db-legend-domains">
                      {identityCards.flatMap(c => R.identityFactions(c)).map((dm, i) => (
                        <span key={`${dm}-${i}`} className="db-domain-pill" style={{ color: `var(--d-${factionKey(dm)})` }}>{dm}</span>
                      ))}
                    </span>
                  </>
                ) : (
                  <>{R.stepCopy.pickIdentity}{multi ? ` (${activeIdentityIds.length}/${R.identity.max} chosen)` : ''}</>
                )}
              </div>
              {ws ? renderWorkspaceLibrary() : (<>
              <div className="db-lib-toolbar">
                {renderLibSearch()}
                {(hasLegend || libStage === 'identity' || bonusStage) && (
                  <label className="db-lib-group">
                    <span>Group</span>
                    <select value={libGroup} onChange={e => chooseLibGroup(e.target.value)}>
                      {Object.entries(GROUPS).map(([k, g]) => <option key={k} value={k}>{g.label}</option>)}
                    </select>
                  </label>
                )}
                {(hasLegend || libStage === 'identity' || bonusStage) && renderLibSort()}
                <span className="db-lib-total">
                  {libResults.length}
                  {libResults.length !== libPool.length && <span className="db-lib-total-of"> of {libPool.length}</span>}
                  {' '}{champStage ? (libPool.length === 1 ? 'champion' : 'champions') : bfStage ? 'battlefields' : hasLegend ? 'cards' : 'legends'}
                </span>
              </div>

              {(hasLegend || libStage === 'identity' || bonusStage) && !bfStage && libPool.length > 0 && (
                <div className="db-lib-filters">
                  {libDomainOpts.length > 1 && (
                    <div className="db-lib-chips" role="group" aria-label={game.faction.label}>
                      <span className="db-lib-chips-label">{game.faction.label}</span>
                      {libDomainOpts.map(dm => {
                        const on = libDomains.includes(dm);
                        const color = dm === NEUTRAL ? 'var(--text-2)' : `var(--d-${factionKey(dm)})`;
                        return (
                          <button
                            key={dm}
                            className={`db-lib-chip db-lib-chip-domain${on ? ' active' : ''}`}
                            style={{ '--chip': color }}
                            aria-pressed={on}
                            onClick={() => toggleIn(setLibDomains, dm)}
                          >
                            <span className="db-rune-dot" style={{ background: color }} />{dm}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {hasLegend && libTypeOpts.length > 1 && (
                    <div className="db-lib-chips" role="group" aria-label="Type">
                      <span className="db-lib-chips-label">Type</span>
                      {libTypeOpts.map(t => (
                        <button
                          key={t}
                          className={`db-lib-chip${libTypes.includes(t) ? ' active' : ''}`}
                          aria-pressed={libTypes.includes(t)}
                          onClick={() => toggleIn(setLibTypes, t)}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  )}
                  {hasLegend && (
                    <div className="db-lib-chips db-lib-costs" role="group" aria-label={R.costLabel}>
                      <span className="db-lib-chips-label">{R.costLabel}</span>
                      {libCostCounts.map((n, e) => (
                        <button
                          key={e}
                          className={`db-lib-chip db-lib-chip-cost${libCosts.includes(e) ? ' active' : ''}`}
                          aria-pressed={libCosts.includes(e)}
                          disabled={!n && !libCosts.includes(e)}
                          title={`${n} card${n !== 1 ? 's' : ''}`}
                          onClick={() => toggleIn(setLibCosts, e)}
                        >
                          {e === R.curveMax ? `${e}+` : e}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="db-lib-chips db-lib-chips-end">
                    {libChipsOn && <button className="db-lib-chip clear" onClick={clearLibChips}>✕ Clear filters</button>}
                  </div>
                </div>
              )}

              {libResults.length
                ? <div className={`db-lib-grid${bfStage ? ' bf' : ''}`} onKeyDown={onLibKey} {...libSwipe}>{renderGrouped(libResults, renderLibTile)}</div>
                : renderLibEmpty()}
              </>)}
            </div>
          ) : view === 'builds' ? (
            <DeckBuildGraph
              deck={active}
              cardById={cardById}
              artOf={artOf}
              costOf={costOf}
              capOf={deckCap}
              searchCards={searchBuildCards}
              decklistFor={decklistFor}
              R={R}
              mutateDeck={(fn) => mutate(active.id, fn)}
              onLoad={switchBuild}
              onGoBuild={() => setView('build')}
              onOpenModal={onOpenModal}
              onStart={startBuilds}
              onPlaytest={R.playtest ? (list, name) => setPlaytest({ list, name }) : undefined}
              needOf={ownership ? (list) => shortfall(list, activeIdentityIds) : undefined}
              onShare={(list, name, notes) => shareList(list, `${active.name} — ${name}`, notes)}
              onOpenOnline={R.openOnline ? (list, name) => openOnline(list, `${active.name} — ${name}`) : undefined}
              onExportImage={({ nodes, lists, records, activeId, statusLabel }) => exportBuildMapImage({
                deckName: active.name, nodes, lists, records, activeId, cardById,
                artOf: (c) => ({ ...c, media: artOf(c).media }),
                identity: identityCards.map(c => ({ ...c, media: artOf(c).media })),
                meta: {
                  gameLabel: game.label, statusLabel, mainMax: R.main.max,
                  factions: [...new Set(identityCards.flatMap(c => R.identityFactions(c)))].map(f => ({ label: f, color: `var(--d-${factionKey(f)})` })),
                },
              })}
              fmtMoney={fmt$}
            />
          ) : view === 'matchups' ? (
            <MatchupBoard
              key={active.id}
              matches={matches}
              builds={(active.builds?.nodes ?? []).filter(n => n.kind !== 'note').map(n => ({ id: n.id, name: n.name || 'Untitled build' }))}
              cardById={cardById}
              buildName={buildName}
              sidingFor={sidingFor}
              renderOppNote={renderOppNote}
              onTrack={() => setTracker(true)}
              onTournament={() => setTournament(true)}
              onPractice={() => setPractice(true)}
              practiceCount={practicePlans.length}
              onPlanSiding={(opp) => {
                addSidingPlan(opp);
                setView('details');
                setTimeout(() => document.querySelector('.db-siding')?.scrollIntoView({ block: 'start' }), 60);
              }}
            />
          ) : view === 'stats' ? (
            <CardStats
              key={active.id}
              deck={active}
              cardById={cardById}
              artOf={artOf}
              costOf={costOf}
              typeOf={R.typeOf}
              capOf={deckCap}
              mutateDeck={(fn) => mutate(active.id, fn)}
              onOpenCard={openInfo}
              onCompare={() => setComparing(true)}
              onStart={startBuilds}
            />
          ) : (
            /* ── Details: stats, matchups, siding, notes, change log ── */
            <div className="db-contents">
              <div className="db-stats-grid">
                {/* Energy curve */}
                <div className="deck-stat-card">
                  <h3>{R.costLabel} curve <span className="db-stat-sub">avg {stats.avgEnergy.toFixed(1)}</span></h3>
                  <div className="db-curve">
                    {stats.curve.map((n, e) => (
                      <div key={e} className="db-curve-col">
                        <span className="db-curve-n">{n || ''}</span>
                        <div className="db-curve-track"><div className="db-curve-bar" style={{ height: `${(n / stats.maxCurve) * 100}%` }} /></div>
                        <span className="db-curve-x">{e === R.curveMax ? `${e}+` : e}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Composition */}
                <div className="deck-stat-card">
                  <h3>Composition</h3>
                  <div className="db-stat-rows">
                    {R.statTypes
                      .filter(([, k]) => stats.types[k] > 0)
                      .map(([label, k]) => (
                        <div key={k} className="db-stat-row"><span>{label}</span><span>{stats.types[k]}</span></div>
                      ))}
                    {analysis.mainCount === 0 && <div className="db-stat-muted">No cards yet.</div>}
                  </div>
                </div>

                {/* Baited Hook — only shown when that Gear is in the main deck */}
                {baitedHookOdds && (
                  <div className="deck-stat-card db-hook-card">
                    <h3>Baited Hook odds</h3>
                    <p className="db-hook-note">Chance the top 5 cards hold a legal target (Might ≤ killed + 1) if that unit is the one sacrificed.</p>
                    <div className="db-hook-rows">
                      {baitedHookOdds.map(({ card, qty, might, pct }) => (
                        <div key={card.id} className="db-hook-row">
                          <span className="db-hook-name">{card.name} <span className="db-hook-qty">×{qty}</span></span>
                          <span className="db-hook-might">{might} Might</span>
                          <div className="db-hook-track"><span className="db-hook-fill" style={{ width: `${pct * 100}%` }} /></div>
                          <span className="db-hook-pct">{Math.round(pct * 100)}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Domains */}
                {domainEntries.length > 0 && (
                  <div className="deck-stat-card">
                    <h3>{R.factionLabel}</h3>
                    <div className="db-stat-rows">
                      {domainEntries.map(([dm, n]) => (
                        <div key={dm} className="db-domain-stat">
                          <span className="db-domain-name" style={{ color: `var(--d-${dm.toLowerCase()})` }}>
                            <span className="db-rune-dot" style={{ background: `var(--d-${dm.toLowerCase()})` }} />{dm}
                          </span>
                          <div className="db-domain-track">
                            <span className="db-domain-fill" style={{ width: `${(n / maxDomain) * 100}%`, background: `var(--d-${dm.toLowerCase()})` }} />
                          </div>
                          <span className="db-domain-n">{n}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Tags */}
                {hasTags && (
                  <div className="deck-stat-card">
                    <h3>Tags</h3>
                    <div className="db-tag-counts">
                      {TAGS.filter(t => stats.tags[t] > 0).map(t => (
                        <span key={t} className="db-tag-count" style={{ color: TAG_COLOR[t], borderColor: TAG_COLOR[t] }}>{t} {stats.tags[t]}</span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Value */}
                <div className="deck-stat-card">
                  <h3>Value</h3>
                  <div className="db-value-row"><span>Deck value</span><span>{pricesLoading ? '…' : fmt$(analysis.deckValue)}</span></div>
                  {ownership && (
                    <div className="db-value-row"><span>To complete</span>
                      <span style={{ color: analysis.missingCost > 0 ? 'var(--warn)' : 'var(--ok)' }}>
                        {pricesLoading ? '…' : fmt$(analysis.missingCost)}
                      </span>
                    </div>
                  )}
                </div>

                {R.hasRunes && analysis.mainCount > 0 && (
                  <PriceMovers
                    title="Price changes" onOpenCard={(card) => openInfo(card)}
                    items={[...identityCards.map(card => ({ card, qty: 1 })), ...analysis.mainRows, ...analysis.battlefieldRows, ...analysis.sideboardRows]}
                  />
                )}

                {/* Missing */}
                {ownership && analysis.missing.length > 0 && (
                  <div className="deck-stat-card">
                    <h3>Missing</h3>
                    {friends.length > 0 && (() => {
                      const covered = analysis.missing.filter(({ card }) => friendsWith(card).length).length;
                      return covered > 0 && (
                        <p className="db-friend-owners" style={{ margin: '0 0 6px' }}>
                          {canShare ? 'Teammates' : 'Friends'} own {covered} of these {analysis.missing.length} cards
                        </p>
                      );
                    })()}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {analysis.missing.map(({ card, short, price }) => (
                        <div key={card.id} className="deck-needed-row">
                          <span style={{ color: 'var(--text-1)', display: 'flex', flexDirection: 'column' }}>
                            {short}× {card.name}
                            {friends.length > 0 && friendsWith(card).length > 0 && (
                              <span className="db-friend-owners">
                                {friendsWith(card).slice(0, 3).map((x) => `${x.name} (${x.n})`).join(', ')}
                              </span>
                            )}
                          </span>
                          <span style={{ color: 'var(--warn)', fontVariantNumeric: 'tabular-nums' }}>{price != null ? fmt$(price * short) : '—'}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

            {/* Matches — legend vs legend, game W/L + dice-roll W/L */}
            {renderSection('Matches', matches.length || null, null, (
              <div className="db-matches">
                <div className="db-match-summary">
                  <div className="db-record">
                    <b className="ok">{mWins}</b><span className="db-record-sep">–</span><b className="bad">{mLosses}</b>
                    {matches.length > 0 && <span className="db-record-pct">{mWinPct}%</span>}
                  </div>
                  <div className="db-record-dice">Dice roll <b>{mDiceWins}</b>–<b>{mDiceLosses}</b></div>
                  {identityCards.length > 0 && <div className="db-record-legend">as {identityCards.map(c => c.name).join(' · ')}</div>}
                </div>

                <div className={`db-event${activeEvent ? ' live' : ''}`}>
                  {activeEvent ? (() => {
                    const r = eventRecord(activeEvent.id);
                    return (
                      <>
                        <span className="db-event-dot" aria-hidden="true" />
                        <span className="db-event-name"><b>{activeEvent.name}</b> · round {r.n + 1} next · <b className="ok">{r.w}</b>–<b className="bad">{r.l}</b></span>
                        <button className="btn" onClick={endEvent}>End event</button>
                      </>
                    );
                  })() : (
                    <>
                      <input
                        className="db-event-input"
                        value={eventName}
                        onChange={(e) => setEventName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') startEvent(); }}
                        placeholder="Event name (Nexus Night, regional…)"
                        aria-label="Event name"
                      />
                      <button className="btn" onClick={startEvent}>Start event</button>
                    </>
                  )}
                  <button className="btn primary db-track-btn" onClick={() => setTracker(true)}>Track a game</button>
                </div>
                {activeEvent && <p className="db-siding-scope-hint">Matches you log now count as rounds of <b>{activeEvent.name}</b>.</p>}

                <div className="db-match-add">
                  <select className="db-champ-select" value={mOpp} onChange={e => setMOpp(e.target.value)}>
                    <option value="">Opponent legend…</option>
                    {legendCards.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <div className="seg">
                    <button className={mResult === 'W' ? 'active' : ''} onClick={() => setMResult('W')}>Win</button>
                    <button className={mResult === 'L' ? 'active' : ''} onClick={() => setMResult('L')}>Loss</button>
                  </div>
                  <div className="seg">
                    <span className="seg-label">Roll</span>
                    <button className={mDice === 'W' ? 'active' : ''} onClick={() => setMDice('W')}>Won</button>
                    <button className={mDice === 'L' ? 'active' : ''} onClick={() => setMDice('L')}>Lost</button>
                  </div>
                  {matchBuilds.length > 0 && (
                    <select className="db-champ-select db-match-build-select" value={quickBuild ?? ''} aria-label="Build played"
                      title="Which build you played — the result counts toward its record"
                      onChange={e => setMBuild({ deckId: active.id, id: e.target.value || null })}>
                      {matchBuilds.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                      <option value="">No specific build</option>
                    </select>
                  )}
                  <button className="btn primary" onClick={addMatch} disabled={!mOpp}>Add match</button>
                </div>
                {renderOppNote(mOpp, true)}

                {events.filter(e => e.id !== activeEvent?.id).length > 0 && (
                  <details className="db-event-history">
                    <summary>Events · {events.filter(e => e.id !== activeEvent?.id).length}</summary>
                    <ul>
                      {[...events].reverse().filter(e => e.id !== activeEvent?.id).map(e => {
                        const r = eventRecord(e.id);
                        return (
                          <li key={e.id}>
                            <span className="db-event-name"><b>{e.name}</b> · {new Date(e.ts).toLocaleDateString()}</span>
                            <span className="db-event-rec"><b className="ok">{r.w}</b>–<b className="bad">{r.l}</b></span>
                            <span className="db-event-rounds">
                              {r.ms.map(m => (
                                <span key={m.id} className={`db-event-round ${m.result === 'W' ? 'win' : 'loss'}`} title={`Round ${m.round}: ${m.result === 'W' ? 'win' : 'loss'} vs ${cardById.get(m.oppLegendId)?.name ?? '?'}`}>
                                  {m.result}
                                </span>
                              ))}
                            </span>
                            <button className="db-match-del" onClick={() => deleteEvent(e.id)} title="Delete event (its matches stay)" aria-label={`Delete event ${e.name}`}>×</button>
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                )}

                {matches.length > 0 && (
                  <div className="db-match-list">
                    {[...matches].reverse().map(m => {
                      const opp = cardById.get(m.oppLegendId);
                      return (
                        <div key={m.id} className="db-match-row">
                          <button className="db-match-thumb" onClick={() => opp && onOpenModal?.(opp)} title={opp?.name}>
                            {opp?.media?.image_url ? <img src={opp.media.image_url} alt="" loading="lazy" /> : null}
                          </button>
                          <span className="db-match-opp">
                            {opp?.name ?? 'Unknown legend'}
                            {m.buildId && buildName(m.buildId) && <span className="db-match-build">{buildName(m.buildId)}</span>}
                            {m.eventId && events.some(e => e.id === m.eventId) && (
                              <span className="db-match-event">R{m.round} · {events.find(e => e.id === m.eventId).name}</span>
                            )}
                            {m.games && <span className="db-match-meta">games {m.games.split('').filter(g => g === 'W').length}–{m.games.split('').filter(g => g !== 'W').length}</span>}
                            {m.note && <span className="db-match-meta">{m.note}</span>}
                            {(m.score || m.turns || m.durationMs) && (
                              <span className="db-match-meta">
                                {m.score ? `${m.score[0]}–${m.score[1]}` : ''}
                                {m.turns ? ` · ${m.turns} turns` : ''}
                                {m.durationMs ? ` · ${Math.round(m.durationMs / 60000)} min` : ''}
                              </span>
                            )}
                          </span>
                          <span className={`db-match-badge ${m.result === 'W' ? 'win' : 'loss'}`}>{m.result === 'W' ? 'Win' : 'Loss'}</span>
                          {m.dice && <span className={`db-match-roll ${m.dice === 'W' ? 'win' : 'loss'}`}>roll {m.dice}</span>}
                          <span className="db-match-date">{fmtLogTime(m.ts)}</span>
                          <button className="db-match-del" onClick={() => deleteMatch(m.id)} title="Delete match">×</button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}

            {/* Siding — per-opponent-legend side-out / side-in plans */}
            {renderSection('Siding', visibleSiding.length || null, null, (
              <div className="db-siding">
                <div className="db-siding-add">
                  <select className="db-champ-select" value={sidingOpp} onChange={e => setSidingOpp(e.target.value)}>
                    <option value="">Opponent legend…</option>
                    {legendCards.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <button className="btn primary" onClick={addSidingPlan} disabled={!sidingOpp}>Add siding plan</button>
                  {practicePlans.length > 0 && <button className="btn" onClick={() => setPractice(true)}>Practice</button>}
                  {visibleSiding.length > 0 && (
                    <>
                      <button className="btn" style={{ marginLeft: 'auto' }} onClick={copySidingGuide}>
                        {sidingCopied ? '✓ Copied' : 'Copy siding guide'}
                      </button>
                      <button className="btn" onClick={exportSidingGuideImage} disabled={sidingImgBusy}>
                        {sidingImgBusy ? 'Exporting…' : '🖼 Export image'}
                      </button>
                      <select className="db-siding-style" value={sidingStyle} onChange={e => chooseSidingStyle(e.target.value)} aria-label="Siding image style" title="Image style">
                        <option value="showcase">Showcase</option>
                        <option value="tournament">Tournament (simple)</option>
                      </select>
                    </>
                  )}
                </div>
                {active.builds?.activeId && (
                  <p className="db-siding-scope-hint">
                    Showing plans for <b>{buildName(active.builds.activeId)}</b> and plans shared by every build. New plans belong to this build.
                  </p>
                )}
                {visibleSiding.length === 0
                  ? <div className="db-zone-empty">No siding plans. Pick an opponent legend to plan what to <b>side out</b> (from your main deck) and <b>side in</b> (from your sideboard).</div>
                  : visibleSiding.map(p => renderSidingPlan(p))}
              </div>
            ))}

            {/* Notes — composer + timestamped running log */}
            {renderSection('Notes', active.noteLog.length || null, null, (
              <div className="db-notes-wrap">
                <textarea
                  className="db-notes"
                  value={active.notes}
                  onChange={e => setNotes(e.target.value)}
                  onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); addNote(); } }}
                  placeholder="Write a note — strategy, matchups, swaps to try, sideboard plan… (Ctrl+Enter to log)"
                  spellCheck={false}
                />
                <div className="deck-btns">
                  <button className="btn primary" onClick={addNote} disabled={!active.notes.trim()}>Add note</button>
                </div>
                {active.noteLog.length > 0 && (
                  <div className="db-note-list">
                    {[...active.noteLog].reverse().map(n => (
                      <div key={n.id} className="db-note-row">
                        <span className="db-log-time">{fmtLogTime(n.ts)}</span>
                        <span className="db-note-text">{n.text}</span>
                        <button className="db-match-del" onClick={() => deleteNote(n.id)} title="Delete note">×</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {/* Change Log — categorized activities with column filters */}
            {renderSection('Change Log', active.log.length || null, null, (
              active.log.length ? (() => {
                const present = LOG_CAT_ORDER.filter(c => active.log.some(e => (e.cat ?? 'other') === c));
                const shown = logCats.length
                  ? active.log.filter(e => logCats.includes(e.cat ?? 'other'))
                  : active.log;
                return (
                  <div className="db-log">
                    <div className="db-log-filters">
                      {present.map(c => {
                        const on = logCats.includes(c);
                        const color = LOG_CATS[c].color;
                        return (
                          <button
                            key={c}
                            className={`db-log-chip${on ? ' active' : ''}`}
                            style={{
                              color,
                              borderColor: on ? color : 'transparent',
                              background: `color-mix(in oklch, ${color} ${on ? 24 : 12}%, transparent)`,
                            }}
                            onClick={() => toggleLogCat(c)}
                          >
                            <span className="db-log-dot" style={{ background: color }} />
                            {LOG_CATS[c].label}
                          </button>
                        );
                      })}
                      {logCats.length > 0 && (
                        <button className="db-log-chip clear" onClick={() => setLogCats([])}>Clear filter</button>
                      )}
                    </div>
                    <div className="db-log-list">
                      <div className="db-log-row head">
                        <span>Time</span>
                        <span>Activity</span>
                        <span>Detail</span>
                      </div>
                      {shown.length === 0 ? (
                        <div className="db-log-none">No entries match this filter.</div>
                      ) : [...shown].reverse().map((e, i) => {
                        const cat = e.cat ?? 'other';
                        const color = LOG_CATS[cat].color;
                        return (
                          <div
                            key={shown.length - i}
                            className="db-log-row"
                            style={{
                              boxShadow: `inset 3px 0 0 ${color}`,
                              background: `color-mix(in oklch, ${color} 7%, transparent)`,
                            }}
                          >
                            <span className="db-log-time">{fmtLogTime(e.ts)}</span>
                            <span className="db-log-cat" style={{ color, background: `color-mix(in oklch, ${color} 22%, transparent)`, borderColor: `color-mix(in oklch, ${color} 40%, transparent)` }}>
                              <span className="db-log-dot" style={{ background: color }} />
                              {LOG_CATS[cat].label}
                            </span>
                            <span className="db-log-text">{e.text}</span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="db-log-foot">
                      <span className="db-log-shown">
                        {logCats.length ? `${shown.length} of ${active.log.length}` : `${active.log.length} entr${active.log.length !== 1 ? 'ies' : 'y'}`}
                      </span>
                      <button className="btn ghost" onClick={clearLog}>Clear log</button>
                    </div>
                  </div>
                );
              })() : <div className="db-zone-empty">No changes yet — edits to this deck get logged here automatically.</div>
            ))}
            </div>
          )}
        </div>

      {/* ── Deck panel ── */}
      {active && (
        <aside className={`db-deck-panel${ws ? ' ws-deck' : ''}`} {...deckSwipe}>
          {ws ? renderWorkspaceDeck() : (<>
          {/* Everything but the counted zones, which are in the health bar */}
          {(coreLoaded || checkChips.length > 0) && <div className="db-status">
            {coreLoaded && (
              <div className="db-core-note" role="status">
                <b>Core package</b> — the main branch of this deck. It's a partial list, so deck size and requirements aren't checked.
              </div>
            )}
            {checkChips.length > 0 && (
              <ul className="db-checklist">
                {checkChips.map(row => (
                  <li
                    key={row.key}
                    className={row.warn ? 'warn' : row.ok ? 'ok' : `bad${row.over ? ' violation' : ''}`}
                  >
                    <span className="db-check-icon">{row.warn ? '!' : row.ok ? '✓' : row.over ? '✕' : ''}</span>{row.label}
                  </li>
                ))}
              </ul>
            )}
          </div>}

          {renderCuts()}

          {/* Identity: Legend(s) + (Riftbound) Chosen Champion */}
          <div
            className={`db-panel-identity${identityCards[0] ? ' has-art' : ''}`}
            style={identityCards[0] && artOf(identityCards[0]).media?.image_url ? { '--hero': `url("${artOf(identityCards[0]).media.image_url}")` } : undefined}
          >
            <div className="db-identity-slot">
              <div className="db-identity-label">{R.identity.label}{multi ? ` ${identityCards.length}/${R.identity.max}` : ''}</div>
              {identityCards.length ? (
                <div className="db-identity-list">
                  {identityCards.map(idCard => (
                    <div key={idCard.id} className="db-mini-card">
                      <button className="db-mini-img" onClick={() => onOpenModal?.(idCard)} title="View details">
                        {artOf(idCard).media?.image_url
                          ? <img src={artOf(idCard).media.image_url} alt={idCard.name} loading="lazy" />
                          : <span className="db-line-ph">{idCard.name.slice(0, 2)}</span>}
                      </button>
                      {renderArtPicker(idCard, 'slot')}
                      <div className="db-mini-info">
                        <span className="db-mini-name">{idCard.name}</span>
                        <span className="db-legend-domains">
                          {R.identityFactions(idCard).map(dm => (
                            <span key={dm} className="db-domain-pill" style={{ color: `var(--d-${factionKey(dm)})` }}>{dm}</span>
                          ))}
                        </span>
                        <button className="btn ghost danger db-mini-remove" onClick={() => removeIdentity(idCard.id)}>Remove</button>
                      </div>
                    </div>
                  ))}
                  {multi && !identityComplete && (
                    <div className="db-identity-empty">{R.identity.max - identityCards.length} more to pick.</div>
                  )}
                </div>
              ) : (
                <div className="db-identity-empty">{R.stepCopy.identityEmpty}</div>
              )}
            </div>

            {bonusActive && <div className="db-identity-slot">
              <div className="db-identity-label">{BL.label} {bonusCards.length}/{BL.count}</div>
              <div className="db-identity-list">
                {bonusCards.map(idCard => (
                  <div key={idCard.id} className="db-mini-card">
                    <button className="db-mini-img" onClick={() => onOpenModal?.(idCard)} title="View details">
                      {artOf(idCard).media?.image_url
                        ? <img src={artOf(idCard).media.image_url} alt={idCard.name} loading="lazy" />
                        : <span className="db-line-ph">{idCard.name.slice(0, 2)}</span>}
                    </button>
                    {renderArtPicker(idCard, 'slot')}
                    <div className="db-mini-info">
                      <span className="db-mini-name">{idCard.name}</span>
                      <span className="db-legend-domains">
                        {R.identityFactions(idCard).map(dm => (
                          <span key={dm} className="db-domain-pill" style={{ color: `var(--d-${factionKey(dm)})` }}>{dm}</span>
                        ))}
                      </span>
                      <button className="btn ghost danger db-mini-remove" onClick={() => toggleBonusLegend(idCard)}>Remove</button>
                    </div>
                  </div>
                ))}
                {bonusCards.length < BL.count && (
                  <div className="db-identity-empty">
                    {BL.count - bonusCards.length} more to pick.{' '}
                    <button className="btn ghost" onClick={() => { setLibPickBonus(true); setLibFilter(''); setView('build'); }}>Choose legends</button>
                  </div>
                )}
              </div>
            </div>}

            {R.hasChampion && <div className="db-identity-slot">
              <div className="db-identity-label">Chosen Champion</div>
              {championOptions.length === 0 ? (
                <div className="db-identity-empty">Add a <b>Champion</b> to your main deck, then pick it here.</div>
              ) : (
                <>
                  <select className="db-champ-select" value={champion?.id ?? ''} onChange={e => chooseChampion(e.target.value)}>
                    <option value="">— Select chosen champion —</option>
                    {championOptions.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  {champion && (
                    <div className="db-mini-card">
                      <button className="db-mini-img" onClick={() => onOpenModal?.(champion)} title="View details">
                        {artOf(champion).media?.image_url
                          ? <img src={artOf(champion).media.image_url} alt={champion.name} loading="lazy" />
                          : <span className="db-line-ph">{champion.name.slice(0, 2)}</span>}
                      </button>
                      {renderArtPicker(champion, 'slot')}
                      <div className="db-mini-info"><span className="db-mini-name">{champion.name}</span></div>
                    </div>
                  )}
                </>
              )}
            </div>}
          </div>

          {renderClassicZones()}
          {renderExportBlock()}
          </>)}
        </aside>
      )}

      {pickedLive && (
        <div className="db-action-bar" role="toolbar" aria-label={`${pickedCard.name} actions`}>
          <div className="db-action-head">
            <span className="db-action-name">{pickedCard.name}</span>
            <span className="db-action-zone">{ZONE_LABEL[picked.zone]} · ×{pickedQty}</span>
            <button className="db-action-close" onClick={() => setPicked(null)} aria-label="Close">✕</button>
          </div>
          <div className="db-action-btns">
            <button className="btn" onClick={() => adjustZone(picked.zone, picked.cardId, -1)}>−1</button>
            <button className="btn" onClick={() => adjustZone(picked.zone, picked.cardId, +1)}>+1</button>
            {picked.zone !== 'main' && <button className="btn" onClick={() => moveCard(picked.cardId, picked.zone, 'main')}>→ Main</button>}
            {picked.zone !== 'sideboard' && <button className="btn" onClick={() => moveCard(picked.cardId, picked.zone, 'sideboard')}>→ Side</button>}
            {picked.zone !== 'bench' && <button className="btn" onClick={() => moveCard(picked.cardId, picked.zone, 'bench')}>→ Bench</button>}
            <select className="db-tag-select" value={active.tags[picked.cardId] ?? ''} onChange={(e) => setTag(picked.cardId, e.target.value)} aria-label="Tag">
              <option value="">🏷 Tag…</option>
              {TAGS.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <button className="btn ghost" onClick={() => onOpenModal?.(pickedCard)}>Details</button>
          </div>
        </div>
      )}

      {sel && view === 'build' && (
        <div className="db-select-bar" role="toolbar" aria-label="Selected cards">
          <b aria-live="polite">{selCount ? `${selCount} selected` : 'Select cards'}</b>
          {[['main', 'Main'], ['sideboard', 'Side'], ['bench', 'Bench']].map(([z, label]) => (
            <button key={z} className="btn" disabled={!selCount} onClick={() => runBatch({ kind: 'move', to: z })} aria-label={`Move to ${ZONE_LABEL[z]}`}>→ {label}</button>
          ))}
          <select value="" disabled={!selCount} onChange={(e) => runBatch({ kind: 'tag', tag: e.target.value === 'none' ? '' : e.target.value })} aria-label="Tag the selected cards">
            <option value="">Tag…</option>
            {TAGS.map(t => <option key={t} value={t}>{t}</option>)}
            <option value="none">No tag</option>
          </select>
          <button className="btn danger" disabled={!selCount} onClick={() => runBatch({ kind: 'remove' })}>Remove</button>
          <button className="btn ghost" onClick={() => setSel(null)}>Done</button>
        </div>
      )}

      {isMobile && (
        <nav className="db-bottomnav" aria-label="Deck">
          {[['cards', 'Cards', null, () => goTo('build', 'cards')], ['deck', 'Deck', `${analysis.mainCount}/${R.main.max}`, () => goTo('build', 'deck')],
            ['builds', 'Builds', null, () => goTo('builds')], ['stats', 'Stats', null, () => goTo('stats')]].map(([id, label, n, go]) => (
            <button key={id} className={navNow === id ? 'active' : ''} aria-current={navNow === id ? 'page' : undefined} onClick={go}>
              <span>{label}</span>{n && <small>{n}</small>}
            </button>
          ))}
          <OverflowMenu
            className={`up${['matchups', 'details'].includes(view) ? ' active' : ''}`} label="More views" trigger="More"
            items={[
              { label: 'Matchups', onSelect: () => goTo('matchups') },
              { label: 'Details, siding and notes', onSelect: () => goTo('details') },
              'divider',
              { label: 'Tournament mode', onSelect: () => setTournament(true) },
              { label: 'Compare two lists…', onSelect: () => setComparing(true) },
            ]}
          />
        </nav>
      )}

      {drag && (
        <div className="db-drag-hint" role="status">
          {drag.from === 'library'
            ? <>Drop on <b>Main</b>, <b>Sideboard</b> or <b>Bench</b> to add a copy</>
            : <>Drop on another zone to move · drop <b>outside the deck</b> to remove · <kbd>Esc</kbd> to cancel</>}
        </div>
      )}
      {artPicker && printings.get(artPicker) && (
        <ArtPicker
          card={cardById.get(artPicker)}
          printings={printings.get(artPicker).printings}
          currentId={active?.arts[artPicker] ?? printings.get(artPicker).base.id}
          onPick={(id) => { setArt(artPicker, id); setArtPicker(null); }}
          onClose={() => setArtPicker(null)}
        />
      )}
      {addSheet && cardById.get(addSheet) && (() => {
        const card = cardById.get(addSheet);
        const { cap, qty, room, why } = libCardInfo(card);
        return (
          <ZoneAddSheet
            card={card} cap={cap} qty={qty} room={room} why={why}
            meta={[R.typeOf(card), factionsOf(card).join(' / ')].filter(Boolean).join(' · ')}
            onAdd={(zone, n) => { addCopies(card, zone, n); setAddSheet(null); }}
            onRemove={(zone) => adjustZone(zone, card.id, -1)}
            onDetails={() => openInfo(card, libIds())}
            onClose={() => setAddSheet(null)}
          />
        );
      })()}
      {info && cardById.get(info.id) && (() => {
        const card = cardById.get(info.id);
        const i = info.ids.indexOf(info.id);
        const step = (by) => (info.ids[i + by] ? () => setInfo({ ...info, id: info.ids[i + by] }) : undefined);
        const legend = card.classification?.type === 'Legend';
        // Outside the library's card steps (a legend, a champion pick) the
        // window offers that step's own action instead of the zones.
        const lib = view === 'build' && libResults.some(r => r.card === card) ? libCardInfo(card) : null;
        const { cap, qty, room, why } = zoneRoom(card, active, R, analysis.battlefieldCount);
        return (
          <CardModal
            {...(cardModalProps?.(card) ?? {})}
            card={artOf(card)}
            onClose={() => setInfo(null)}
            onPrev={step(-1)} onNext={step(1)}
            position={info.ids.length > 1 ? `${i + 1} of ${info.ids.length}` : null}
          >
            {lib && !lib.zoned
              ? <button className="btn primary" disabled={lib.atCap} onClick={() => { lib.pick(); setInfo(null); }}>{lib.actionLabel}</button>
              : !legend && card.classification?.type !== 'Rune' && (
                <ZoneAdd
                  className="modal" name={card.name} cap={cap} qty={qty} room={room} why={why}
                  onAdd={(zone, n) => addCopies(card, zone, n)}
                  onRemove={(zone) => adjustZone(zone, card.id, -1)}
                />
              )}
          </CardModal>
        );
      })()}
      {toast && (
        <div key={toast.at} className={`db-toast${toast.undo ? ' has-undo' : ''}`} role="status">
          <span>{toast.text}</span>
          {toast.undo && <button onClick={undoDeck}>Undo</button>}
        </div>
      )}
      {comparing && (
        <CompareLists
          sources={compareSources()} nameMap={nameMap} cardById={cardById} costOf={costOf}
          onOpenCard={openInfo} onClose={() => setComparing(false)}
        />
      )}
      {practice && practicePlans.length > 0 && (
        <SidingPractice
          plans={practicePlans} main={Object.fromEntries(analysis.mainRows.map(r => [r.card.id, r.qty]))} sideboard={active.sideboard}
          cardById={cardById} onClose={() => setPractice(false)}
        />
      )}
      {tournament && (
        <TournamentMode
          deckId={active.id} deckName={active.name}
          buildName={loadedNode?.name ?? null}
          legendCards={legendCards} cardById={cardById}
          sidingFor={sidingFor} renderOppNote={renderOppNote}
          event={activeEvent} rounds={activeEvent ? eventRecord(activeEvent.id).ms : []}
          onStartEvent={startEvent} onEndEvent={endEvent} onSave={saveMatch}
          onClose={() => setTournament(false)}
        />
      )}
      {tracker && (
        <MatchTracker
          title={active.name}
          subtitle={identityCards.map(c => c.name).join(' · ')}
          builds={matchBuilds}
          defaultBuildId={defaultMatchBuild}
          legendCards={legendCards}
          cardById={cardById}
          scoreToWin={R.scoreToWin ?? 8}
          event={activeEvent ? { name: activeEvent.name, round: eventRecord(activeEvent.id).n + 1 } : null}
          onSave={saveMatch}
          onClose={() => setTracker(false)}
          sidingFor={sidingFor}
          renderOppNote={(id) => renderOppNote(id)}
          onOpenModal={onOpenModal}
        />
      )}
      {playtest && R.playtest && (
        <PlaytestModal
          title={playtest.name}
          deckIds={playtestPool(playtest.list, cardById, R.typeOf, R.playtest.skipTypes)}
          cardById={cardById}
          artOf={artOf}
          costOf={costOf}
          rules={R.playtest}
          onOpenModal={onOpenModal}
          onClose={() => setPlaytest(null)}
        />
      )}
    </div>
  );
}
