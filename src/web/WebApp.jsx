import { useCallback, useEffect, useRef, useState } from 'react';
import Decks from '../pages/Decks';
import CardModal from '../components/CardModal';
import ThemeBackdrop from '../components/ThemeBackdrop';
import { getGame } from '../games';
import { GameContext } from '../games/GameContext';
import { storageKeys } from '../games/storage';
import { augmentRunes } from '../utils/runeArt';
import { completePrices } from '../utils/analysis';
import { THEMES, switchTheme, loadThemeId } from '../themes';
import logoUrl from '../assets/logo.png';
import { findShareCode, decodeShare } from '../utils/shareLink';
import { uniqueById } from '../utils/dedupeCards';

// Standalone deck builder for GitHub Pages. The card list and prices come from
// a snapshot the Pages workflow builds (scripts/build-web-data.mjs) because the
// browser can't reach Riot's gallery or tcgcsv directly. Decks live in this
// browser's localStorage under the same key the app uses.

const game = getGame('riftbound');
const DECKS_KEY = storageKeys(game.id).decks;
const DATA_BASE = `${import.meta.env.BASE_URL}data/`;
const APP_URL = 'https://github.com/nappey/riftbound-collection-manager/releases/latest';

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

export default function WebApp() {
  const [allCards, setAllCards] = useState([]);
  const [prices, setPrices] = useState({});
  const [meta, setMeta] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [error, setError] = useState('');
  const [decks, setDecks] = useState(loadDecks);
  const [modalCard, setModalCard] = useState(null);
  const [newDeckLegend, setNewDeckLegend] = useState(null);
  const [themeId, setThemeId] = useState(loadThemeId);
  const [notice, setNotice] = useState('');
  const fileRef = useRef(null);
  const [sharedDeck, setSharedDeck] = useState(null); // decoded #deck= link, until the builder opens it
  const consumeShared = useCallback(() => setSharedDeck(null), []);

  // Share links (#deck=…) open as a new deck; the hash is cleared so a reload
  // doesn't add it twice.
  useEffect(() => {
    const read = () => {
      const code = findShareCode(window.location.hash);
      if (!code) return;
      history.replaceState(null, '', window.location.pathname + window.location.search);
      decodeShare(code).then(p => {
        if (p) setSharedDeck(p);
        else { setNotice("That share link couldn't be read."); setTimeout(() => setNotice(''), 2600); }
      });
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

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

  const flash = (text) => { setNotice(text); setTimeout(() => setNotice(''), 2600); };

  const startDeck = useCallback((card) => { setNewDeckLegend(card); setModalCard(null); }, []);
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
      <ThemeBackdrop />
      <div className="app web-app">
        <header className="app-header web-header">
          <div className="brand">
            <img className="brand-mark" src={logoUrl} alt="" />
            <div className="brand-name">
              Riftbound <span className="muted">/ Deck Builder</span>
            </div>
          </div>
          <div className="header-right web-header-right">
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
            <a className="btn ghost web-help-link" href="../guide/">Guide</a>
            <button className="btn ghost" onClick={backupDecks} disabled={!decks.length} title="Download your decks as a file">Back up decks</button>
            <button className="btn ghost" onClick={() => fileRef.current?.click()} title="Load decks from a backup file">Restore</button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) restoreDecks(f); e.target.value = ''; }}
            />
            <a className="btn primary web-app-link" href={APP_URL} target="_blank" rel="noreferrer">Get the app</a>
          </div>
        </header>

        <main className="web-main">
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
          {status === 'ready' && (
            <Decks
              allCards={allCards}
              collection={{}}
              foilCollection={{}}
              prices={prices}
              pricesLoading={false}
              decks={decks}
              setDecks={setDecks}
              onOpenModal={setModalCard}
              newDeckLegend={newDeckLegend}
              onNewDeckConsumed={consumeNewDeck}
              sharedDeck={sharedDeck}
              onSharedDeckConsumed={consumeShared}
              ownership={false}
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
      {notice && <div className="web-notice" role="status">{notice}</div>}
    </GameContext.Provider>
  );
}
