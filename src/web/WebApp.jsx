import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Decks from '../pages/Decks';
import Tournaments from '../pages/Tournaments';
import SlidingTabs from '../components/SlidingTabs';
import { runningEvent } from '../utils/events';
import CardModal from '../components/CardModal';
import OverflowMenu from '../components/OverflowMenu';
import { useIsMobile } from '../hooks/useIsMobile';
import ThemeBackdrop from '../components/ThemeBackdrop';
import { getGame } from '../games';
import { GameContext } from '../games/GameContext';
import { storageKeys } from '../games/storage';
import { augmentRunes } from '../utils/runeArt';
import { completePrices } from '../utils/analysis';
import { THEMES, switchTheme, loadThemeId } from '../themes';
import logoUrl from '../assets/logo.png';
import { findShareCode, decodeShare, deckLink, readShare } from '../utils/shareLink';
import { uniqueById } from '../utils/dedupeCards';
import { indexPrintings } from '../utils/printings';
import { DisplayDialog } from '../components/DisplayOptions';
import { install, useCanInstall, useOnline } from './pwa';
import { deckCardIds, saveDeckImages } from './offlineImages';
import { setPlace, useKeepScroll, usePlace } from '../hooks/usePlace';
import SharedDeckPage from './SharedDeckPage';

// Standalone deck builder for GitHub Pages. The card list and prices come from
// a snapshot the Pages workflow builds (scripts/build-web-data.mjs) because the
// browser can't reach Riot's gallery or tcgcsv directly. Decks live in this
// browser's localStorage under the same key the app uses.

const game = getGame('riftbound');
const DECKS_KEY = storageKeys(game.id).decks;
const DATA_BASE = `${import.meta.env.BASE_URL}data/`;

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

// Snapshot first; in local dev (no snapshot) fall back to the live sources
// through the Vite proxies, exactly like the app's browser build.
async function loadData() {
  try {
    const [cards, prices, meta] = await Promise.all([
      fetchJson(`${DATA_BASE}cards.json`),
      fetchJson(`${DATA_BASE}prices.json`).catch(() => ({})),
      fetchJson(`${DATA_BASE}meta.json`).catch(() => null),
    ]);
    return { cards: augmentRunes(uniqueById(cards)), prices, meta };
  } catch (e) {
    if (!import.meta.env.DEV) throw e;
    const tcgcsvBase = `/tcgcsv/tcgplayer/${game.prices.tcgcsvCategory}`;
    const [cards, prices] = await Promise.all([
      game.api.loadCards({ isElectron: false, tcgcsvBase, riotBase: '/riot' }),
      game.prices.load(tcgcsvBase).catch(() => ({})),
    ]);
    return { cards, prices, meta: { builtAt: null, live: true } };
  }
}

function loadDecks() {
  try { return JSON.parse(localStorage.getItem(DECKS_KEY)) || []; } catch { return []; }
}

// Decks only live in this browser, so after a stretch of edits with no backup
// file the page suggests making one. { edits, at } — edits since the last
// backup (or "Later"), and when that backup was made.
const BACKUP_KEY = 'riftbound-web-backup';
const REMIND_AFTER = 30;
function loadBackupState() {
  try { return { edits: 0, at: null, ...JSON.parse(localStorage.getItem(BACKUP_KEY)) }; } catch { return { edits: 0, at: null }; }
}

const clearHash = () => history.replaceState(null, '', window.location.pathname + window.location.search);

export default function WebApp() {
  const [allCards, setAllCards] = useState([]);
  const [prices, setPrices] = useState({});
  const [meta, setMeta] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | ready | error
  useKeepScroll(status === 'ready');
  const [error, setError] = useState('');
  const [decks, setDecks] = useState(loadDecks);
  const [modalCard, setModalCard] = useState(null);
  const [newDeckLegend, setNewDeckLegend] = useState(null);
  const [themeId, setThemeId] = useState(loadThemeId);
  const [notice, setNotice] = useState('');
  const isMobile = useIsMobile();
  const [backup, setBackup] = useState(loadBackupState);
  const editDecks = useCallback((next) => {
    setDecks(next);
    setBackup(b => ({ ...b, edits: b.edits + 1 }));
  }, []);
  const fileRef = useRef(null);
  const [sharedDeck, setSharedDeck] = useState(null); // decoded #tree= link or a saved #deck= one, until the builder opens it
  const [linked, setLinked] = useState(null); // decoded #deck= link being looked at
  const consumeShared = useCallback(() => setSharedDeck(null), []);

  const [page, setPage] = usePlace('web-page', 'decks', (p) => p === 'decks' || p === 'tournaments');
  const [deckOpen, setDeckOpen] = useState(false);
  const [openDeck, setOpenDeck] = useState(null);
  const consumeOpenDeck = useCallback(() => setOpenDeck(null), []);
  const openDeckPage = (req) => { setOpenDeck(req); setPage('decks'); };
  const openEvents = useCallback((deckId) => { if (deckId) setPlace('event-deck', deckId); setPage('tournaments'); }, [setPage]);

  const online = useOnline();
  const canInstall = useCanInstall();
  const [showDisplay, setShowDisplay] = useState(false);

  // #deck=… shows the list, and stays in the address so it can be reloaded or
  // passed on. #tree=… opens as a new deck; its hash is cleared so a reload
  // doesn't add it twice.
  useEffect(() => {
    const read = () => {
      const code = findShareCode(window.location.hash);
      if (!code) return;
      decodeShare(code).then(p => {
        if (p && p.kind !== 'build-tree' && p.g === game.id) { setLinked(p); return; }
        clearHash();
        if (p) { setPage('decks'); setSharedDeck(p); }
        else { setNotice("That share link couldn't be read."); setTimeout(() => setNotice(''), 2600); }
      });
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [setPage]);

  useEffect(() => {
    let live = true;
    loadData()
      .then(({ cards, prices: p, meta: m }) => {
        if (!live) return;
        setAllCards(cards);
        setPrices(completePrices(p));
        setMeta(m);
        setStatus('ready');
      })
      .catch((e) => { if (live) { setError(e?.message ?? String(e)); setStatus('error'); } });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    try { localStorage.setItem(DECKS_KEY, JSON.stringify(decks)); } catch { /* storage full or blocked */ }
  }, [decks]);

  useEffect(() => {
    try { localStorage.setItem(BACKUP_KEY, JSON.stringify(backup)); } catch { /* storage full or blocked */ }
  }, [backup]);

  // A while after the last change, save the decks' card pictures for offline use.
  useEffect(() => {
    if (status !== 'ready' || !online || !decks.length) return undefined;
    const stop = new AbortController();
    const t = setTimeout(() => {
      const byId = new Map(allCards.map(c => [c.id, c]));
      // Rune decks hold domains, not cards; the builder shows each domain's main printing.
      const printings = indexPrintings(allCards);
      const domains = new Set(decks.flatMap(d => Object.keys(d.runes ?? {})));
      const runes = allCards.filter(c => c.classification?.type === 'Rune' && printings.get(c.id)?.base === c && c.classification.domain?.some(x => domains.has(x)));
      const urls = [...decks.flatMap(d => [...deckCardIds(d, byId)].map(id => byId.get(id))), ...runes].map(c => c.media?.image_url).filter(Boolean);
      saveDeckImages(urls, stop.signal).catch(() => { /* storage full or blocked */ });
    }, 8000);
    return () => { clearTimeout(t); stop.abort(); };
  }, [status, online, decks, allCards]);

  const flash = (text) => { setNotice(text); setTimeout(() => setNotice(''), 2600); };

  const cardById = useMemo(() => new Map(allCards.map(c => [c.id, c])), [allCards]);
  const linkedDeck = useMemo(() => (linked && cardById.size
    ? readShare(linked, { hasCard: (id) => cardById.has(id), isFaction: (d) => (game.deck.elementalFactions ?? game.faction.values).includes(d) })
    : null), [linked, cardById]);
  const closeLinked = () => { clearHash(); setLinked(null); window.scrollTo(0, 0); };

  const startDeck = useCallback((card) => { setPage('decks'); setNewDeckLegend(card); setModalCard(null); }, [setPage]);
  const consumeNewDeck = useCallback(() => setNewDeckLegend(null), []);

  // Decks only live in this browser, so offer a file backup / restore.
  function backupDecks() {
    const blob = new Blob([JSON.stringify({ kind: 'riftbound-decks', version: 1, exportedAt: new Date().toISOString(), decks }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `riftbound-decks-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setBackup({ edits: 0, at: Date.now() });
  }
  async function restoreDecks(file) {
    try {
      const data = JSON.parse(await file.text());
      const incoming = Array.isArray(data) ? data : data?.decks;
      if (!Array.isArray(incoming)) throw new Error('No decks in that file');
      const valid = incoming.filter(d => d && typeof d.id === 'string' && typeof d.name === 'string');
      setDecks(prev => {
        const byId = new Map(prev.map(d => [d.id, d]));
        for (const d of valid) byId.set(d.id, d); // same deck id → the file's copy wins
        return [...byId.values()];
      });
      flash(`Restored ${valid.length} deck${valid.length === 1 ? '' : 's'}`);
    } catch (e) {
      flash(`Couldn't read that file — ${e?.message ?? e}`);
    }
  }

  const updated = meta?.builtAt
    ? new Date(meta.builtAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : meta?.live ? 'live (dev)' : null;

  return (
    <GameContext.Provider value={game}>
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to the deck builder</a>
      <ThemeBackdrop />
      <div className="app web-app">
        <header className="app-header web-header">
          <div className="brand">
            <img className="brand-mark" src={logoUrl} alt="" />
            <div className="brand-name">
              {isMobile ? 'Deck Builder' : <>Riftbound <span className="muted">/ Deck Builder</span></>}
            </div>
          </div>
          <div className="header-right web-header-right">
            {!online && <span className="web-offline" role="status" title="Your decks still save in this browser. Prices and the card list update when you’re back online.">Offline</span>}
            {updated && <span className="web-updated" title="When the card list was last refreshed">Cards updated {updated}</span>}
            <label className="web-theme" title="Theme">
              <span className="sr-only">Theme</span>
              <select
                value={themeId}
                onChange={(e) => { setThemeId(e.target.value); switchTheme(e.target.value); }}
              >
                {THEMES.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            {isMobile ? (
              <OverflowMenu
                label="Menu"
                items={[
                  { label: 'Back up decks', disabled: !decks.length, onSelect: backupDecks },
                  { label: 'Restore from a backup', onSelect: () => fileRef.current?.click() },
                  'divider',
                  { label: 'Display', hint: 'Text, contrast', onSelect: () => setShowDisplay(true) },
                  canInstall && { label: 'Install on this phone', onSelect: install },
                  { label: 'How to use this', onSelect: () => { window.location.href = '../guide/'; } },
                  { label: 'All tools', onSelect: () => { window.location.href = '../'; } },
                ]}
              />
            ) : (<>
              <button className="btn ghost" onClick={() => setShowDisplay(true)} title="Text size, contrast and motion">Display</button>
              {canInstall && <button className="btn ghost" onClick={install} title="Open the deck builder in its own window, also offline">Install</button>}
              <a className="btn ghost web-help-link" href="../guide/">Guide</a>
              <button className="btn ghost" onClick={backupDecks} disabled={!decks.length} title="Download your decks as a file">Back up decks</button>
              <button className="btn ghost" onClick={() => fileRef.current?.click()} title="Load decks from a backup file">Restore</button>
            </>)}
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) restoreDecks(f); e.target.value = ''; }}
            />
          </div>
        </header>

        <main className="web-main" id="main" tabIndex={-1}>
          {status === 'loading' && (
            <div className="web-state">
              <div className="web-spinner" aria-hidden="true" />
              <div>Loading cards…</div>
            </div>
          )}
          {status === 'error' && (
            <div className="web-state error">
              <b>Couldn't load the card list.</b>
              <span>{error}</span>
              <button className="btn" onClick={() => window.location.reload()}>Try again</button>
            </div>
          )}
          {status === 'ready' && decks.length > 0 && backup.edits >= REMIND_AFTER && (
            <div className="web-backup" role="status">
              <span>
                <b>Back up your decks?</b> They’re saved only in this browser, so clearing its data deletes them.{' '}
                {backup.at
                  ? `Last backup: ${new Date(backup.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.`
                  : 'You haven’t made a backup yet.'}
              </span>
              <button className="btn primary" onClick={backupDecks}>Back up now</button>
              <button className="btn ghost" onClick={() => setBackup(b => ({ ...b, edits: 0 }))}>Later</button>
            </div>
          )}
          {status === 'ready' && linkedDeck && (
            <SharedDeckPage
              deck={linkedDeck} link={deckLink(findShareCode(window.location.hash))} cardById={cardById} onOpenModal={setModalCard} onClose={closeLinked}
            >
              <button className="btn primary" onClick={() => { setPage('decks'); setSharedDeck(linkedDeck); closeLinked(); flash('Saved to your decks'); }}>Save to my decks</button>
            </SharedDeckPage>
          )}
          {status === 'ready' && !linkedDeck && !(page === 'decks' && deckOpen) && (
            <SlidingTabs
              className="sub-tabs web-tabs" ariaLabel="Pages" active={page} onSelect={setPage}
              items={[{ id: 'decks', label: 'My Decks' }, { id: 'tournaments', label: 'Tournaments', badge: decks.some(runningEvent) ? 'Live' : null }]}
            />
          )}
          {status === 'ready' && !linkedDeck && page === 'tournaments' && (
            <Tournaments
              decks={decks} setDecks={editDecks} allCards={allCards} onOpenModal={setModalCard}
              onPlay={(deckId) => openDeckPage({ deckId, play: true })}
              onOpenDeck={(deckId) => openDeckPage({ deckId })}
              onNewDeck={() => setPage('decks')}
            />
          )}
          {status === 'ready' && !linkedDeck && page === 'decks' && (
            <Decks
              allCards={allCards}
              collection={{}}
              foilCollection={{}}
              prices={prices}
              pricesLoading={false}
              decks={decks}
              setDecks={editDecks}
              onOpenModal={setModalCard}
              onEditingChange={setDeckOpen}
              openDeck={openDeck}
              onOpenDeckConsumed={consumeOpenDeck}
              onOpenEvents={openEvents}
              newDeckLegend={newDeckLegend}
              onNewDeckConsumed={consumeNewDeck}
              sharedDeck={sharedDeck}
              onSharedDeckConsumed={consumeShared}
              ownership={false}
              cardModalProps={(card) => ({ price: prices[card.tcgplayer_id] ?? null, pricesLoading: false })}
            />
          )}
        </main>

        <footer className="web-footer">
          Decks are saved in this browser — use <b>Back up decks</b> to keep a copy.
          Card data from Riot&apos;s Riftbound card gallery, prices from TCGplayer via tcgcsv.
          Not affiliated with Riot Games.
          <nav className="web-footer-links">
            <a href="../">Home</a> · <a href="../guide/">How to use this</a> · <a href="../set-entry/">Set Entry</a> · <a href="../thumbnail/">Thumbnail Maker</a>
          </nav>
        </footer>
      </div>

      <CardModal
        card={modalCard}
        price={modalCard ? prices[modalCard.tcgplayer_id] ?? null : null}
        pricesLoading={false}
        onClose={() => setModalCard(null)}
        onStartDeck={startDeck}
      />
      {showDisplay && <DisplayDialog onClose={() => setShowDisplay(false)} />}
      {notice && <div className="web-notice" role="status">{notice}</div>}
    </GameContext.Provider>
  );
}
