import { useEffect, useMemo, useState } from 'react';
import CardModal from '../components/CardModal';
import ThemeBackdrop from '../components/ThemeBackdrop';
import { getGame, DEFAULT_GAME } from '../games';
import { GameContext } from '../games/GameContext';
import { useKeepScroll } from '../hooks/usePlace';
import { signedInHere } from '../sync/cloud';
import { builderUrl, decodeShare, deckLink, findShareCode, readShare } from '../utils/shareLink';
import { IS_SITE, loadSiteCards } from './siteData';
import { keepForApp } from './linkedDeck';
import SharedDeckPage from './SharedDeckPage';
import logoUrl from '../assets/logo.png';
import './web.css';

// /deck?d=… on the team website: a decklist link, open to anyone. It sits
// outside the Discord sign-in, and shows nothing but the deck in the link.

const game = getGame(DEFAULT_GAME);
const loadCards = () => (IS_SITE ? loadSiteCards() : game.api.loadCards({
  isElectron: false, tcgcsvBase: `/tcgcsv/tcgplayer/${game.prices.tcgcsvCategory}`, riotBase: '/riot',
}));
const isFaction = (d) => (game.deck.elementalFactions ?? game.faction.values).includes(d);

export default function DeckLinkPage() {
  const code = findShareCode(window.location.href);
  const [state, setState] = useState({ cards: null, payload: null, error: null });
  const [modalCard, setModalCard] = useState(null);
  useKeepScroll(!!state.cards);
  useEffect(() => {
    let live = true;
    Promise.all([loadCards(), decodeShare(code)])
      .then(([cards, p]) => {
        if (!live) return;
        const payload = p && p.kind !== 'build-tree' && p.g === game.id ? p : null;
        setState({ cards, payload, error: payload ? null : "This link couldn't be read. Ask for a new one." });
      })
      .catch((e) => { if (live) setState({ cards: null, payload: null, error: `Couldn't load the card list. ${e?.message ?? e}` }); });
    return () => { live = false; };
  }, [code]);
  const cardById = useMemo(() => new Map((state.cards ?? []).map((c) => [c.id, c])), [state.cards]);
  const deck = useMemo(() => (state.payload ? readShare(state.payload, { hasCard: (id) => cardById.has(id), isFaction }) : null), [state.payload, cardById]);
  useEffect(() => { if (deck) document.title = deck.n; }, [deck]);

  const member = signedInHere();
  const save = () => { keepForApp(deck); window.location.assign('./'); };
  return (
    <GameContext.Provider value={game}>
      <ThemeBackdrop />
      <div className="lk-shell">
        <header className="lk-top">
          <a href="./"><img src={logoUrl} alt="" width="28" height="28" /> Card Manager</a>
        </header>
        <main>
          {state.error ? (
            <div className="web-state error"><b>{state.error}</b></div>
          ) : !deck ? (
            <div className="web-state" role="status"><div className="web-spinner" aria-hidden="true" />Loading the deck…</div>
          ) : (
            <SharedDeckPage deck={deck} link={deckLink(code)} cardById={cardById} onOpenModal={setModalCard}>
              {member
                ? <button className="btn primary" onClick={save}>Save to my decks</button>
                : <a className="btn primary" href={builderUrl(code)}>Open in the deck builder</a>}
              {!member && <button className="btn" onClick={save} title="For members of our Discord server">Sign in and save it</button>}
            </SharedDeckPage>
          )}
        </main>
        <footer className="web-footer">Unofficial fan project, not affiliated with Riot Games.</footer>
      </div>
      <CardModal card={modalCard} price={null} pricesLoading={false} onClose={() => setModalCard(null)} />
    </GameContext.Provider>
  );
}
