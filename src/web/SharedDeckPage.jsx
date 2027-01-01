import { useMemo, useState } from 'react';
import { useGame } from '../games/GameContext';
import { usePlace } from '../hooks/usePlace';
import { isBattlefield } from '../utils/playset';
import DeckBoard, { BoardViewSwitch, DeckHero } from '../components/DeckBoard';

// What someone sees when they open a decklist link: the deck as cards. Nothing
// is saved until they choose to keep it. `deck` comes from readShare(); `children`
// are the page's own buttons, `link` is what Copy link copies.
export default function SharedDeckPage({ deck, link, cardById, onClose, onOpenModal, children }) {
  const game = useGame();
  const R = game.deck;
  const [view, setView] = usePlace('link-view', 'cards');
  const [copied, setCopied] = useState(null);
  const cards = (ids) => ids.map((id) => cardById.get(id)).filter(Boolean);
  const identityCards = useMemo(() => deck.id.map((id) => cardById.get(id)).filter(Boolean), [deck.id, cardById]);
  const list = useMemo(() => ({ main: deck.m, sideboard: deck.s, bench: deck.b, runes: deck.r, championId: deck.ch }), [deck]);
  const factions = [...new Set(identityCards.flatMap((c) => R.identityFactions(c)))];

  async function copy(what, text) {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 1800); } catch { /* clipboard blocked */ }
  }
  function decklist() {
    const rows = (m) => Object.entries(m).map(([id, qty]) => ({ card: cardById.get(id), qty }));
    const main = rows(list.main);
    return R.buildDecklistText({
      deck: list, identityCards, champion: cardById.get(deck.ch) ?? null, bonusCards: cards(deck.bl),
      analysis: { mainRows: main.filter((r) => !isBattlefield(r.card)), battlefieldRows: main.filter((r) => isBattlefield(r.card)), sideboardRows: rows(list.sideboard) },
    });
  }
  return (
    <div className="lk-page">
      <DeckHero title={deck.n} sub={identityCards.map((c) => c.name).join(' · ') || 'No legend'} identityCards={identityCards} factions={factions}
        list={list} runes={list.runes} limits={{ main: R.main.max }} cardById={cardById}>
        {children}
        <button className="btn" onClick={() => copy('list', decklist())}>{copied === 'list' ? '✓ Copied' : 'Copy decklist'}</button>
        <button className="btn" onClick={() => copy('link', link)}>{copied === 'link' ? '✓ Copied' : 'Copy link'}</button>
        {onClose && <button className="btn ghost" onClick={onClose}>My decks</button>}
      </DeckHero>
      {deck.no && <section className="lk-list lk-notes"><h2>Notes</h2>{deck.no}</section>}
      <section className="lk-list">
        <div className="lk-bar"><p>Click a card to read it.</p><BoardViewSwitch view={view} onView={setView} /></div>
        <DeckBoard list={list} cardById={cardById} view={view} championId={deck.ch} onOpenModal={onOpenModal} />
      </section>
    </div>
  );
}
