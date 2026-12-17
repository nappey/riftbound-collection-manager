import { useMemo, useRef, useState } from 'react';
import { shuffle, atLeastOne, seenBy } from '../utils/playtest';
import './modals.css';
import { useModalFocus } from '../hooks/useModalFocus';

const TURNS = [1, 2, 3, 4, 5];
const pct = (p) => `${Math.round(p * 100)}%`;

// Draw sample hands from a list: opening hand, mulligan, then a draw per turn,
// with the odds of hitting a cheap play or a chosen card by each turn.
function deal(ids, r) {
  const lib = shuffle(ids);
  return { hand: lib.slice(0, r.hand), library: lib.slice(r.hand), stage: 'mulligan', picked: [], turn: 0, drawn: [] };
}

export default function PlaytestModal({ title, deckIds, cardById, artOf, costOf, rules, onClose, onOpenModal }) {
  const [game, setGame] = useState(() => deal(deckIds, rules));
  const [onPlay, setOnPlay] = useState(true);
  const [track, setTrack] = useState('');
  const [cheap, setCheap] = useState(2);
  const dialogRef = useRef(null);

  useModalFocus(dialogRef);

  const newHand = () => setGame(deal(deckIds, rules));
  function togglePick(i) {
    if (game.stage !== 'mulligan') return;
    setGame(g => {
      const has = g.picked.includes(i);
      if (!has && g.picked.length >= rules.mulligan) return g;
      return { ...g, picked: has ? g.picked.filter(x => x !== i) : [...g.picked, i] };
    });
  }
  // Set the picked cards aside, draw that many, put them at the bottom.
  function keep() {
    setGame(g => {
      const lib = [...g.library];
      const hand = [...g.hand];
      const aside = g.picked.map(i => hand[i]);
      const fresh = lib.splice(0, aside.length);
      g.picked.forEach((i, k) => { hand[i] = fresh[k]; });
      return { ...g, hand, library: [...lib, ...aside], stage: 'play', picked: [], turn: 1, drawn: g.picked };
    });
  }
  // 1–9 pick cards to send back, Enter keeps / D draws, N new hand, Esc closes.
  function onKeyDown(e) {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (/^[1-9]$/.test(k) && game.stage === 'mulligan' && Number(k) <= game.hand.length) togglePick(Number(k) - 1);
    else if (k === 'enter' && game.stage === 'mulligan' && e.target.tagName !== 'BUTTON') keep();
    else if (k === 'd' && game.stage === 'play') draw();
    else if (k === 'n') newHand();
    else return;
    e.preventDefault();
  }
  function draw() {
    setGame(g => {
      if (!g.library.length) return g;
      const [top, ...rest] = g.library;
      return { ...g, hand: [...g.hand, top], library: rest, turn: g.turn + 1, drawn: [g.hand.length] };
    });
  }

  // Odds, from the deck as a whole (no mulligan).
  const pop = deckIds.length;
  const cheapHits = deckIds.filter(id => (costOf(cardById.get(id)) ?? 99) <= cheap).length;
  const trackHits = track ? deckIds.filter(id => id === track).length : 0;
  const uniqueCards = useMemo(
    () => [...new Set(deckIds)].map(id => cardById.get(id)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)),
    [deckIds, cardById],
  );
  const row = (label, hits) => ({
    label, hits,
    cells: TURNS.map(t => atLeastOne(pop, hits, seenBy(rules, t, onPlay))),
  });
  const rows = [row(`A card costing ${cheap} or less`, cheapHits)];
  if (track) rows.push(row(cardById.get(track)?.name ?? 'Card', trackHits));

  const handCost = game.hand.reduce((s, id) => s + (costOf(cardById.get(id)) ?? 0), 0);

  return (
    <div className="pt-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pt-dialog" role="dialog" aria-modal="true" aria-label={`Playtest ${title}`} tabIndex={-1} ref={dialogRef} onKeyDown={onKeyDown}>
        <header className="pt-head">
          <div>
            <h2>Playtest · {title}</h2>
            <p>{pop} cards · opening hand {rules.hand} · set aside up to {rules.mulligan} · draw {rules.draw} a turn</p>
          </div>
          <button className="pt-x" onClick={onClose} aria-label="Close playtest">✕</button>
        </header>

        {pop < rules.hand ? (
          <p className="pt-empty">This list has fewer than {rules.hand} cards — add some before playtesting.</p>
        ) : (
          <>
            <div className="pt-bar">
              <span className="pt-stage">
                {game.stage === 'mulligan'
                  ? <>Opening hand — click up to <b>{rules.mulligan}</b> cards to send back</>
                  : <>Turn <b>{game.turn}</b> · {game.hand.length} in hand · {game.library.length} left</>}
              </span>
              <span className="pt-hand-cost">Total cost {handCost}</span>
              {game.stage === 'mulligan'
                ? <button className="btn primary" onClick={keep}>{game.picked.length ? `Mulligan ${game.picked.length}` : 'Keep hand'}</button>
                : <button className="btn primary" onClick={draw} disabled={!game.library.length}>Draw</button>}
              <button className="btn" onClick={newHand}>New hand</button>
            </div>

            <div className="pt-hand">
              {game.hand.map((id, i) => {
                const card = cardById.get(id);
                const img = card ? artOf(card).media?.image_url : null;
                const picked = game.picked.includes(i);
                return (
                  <button
                    key={`${i}-${id}`}
                    className={`pt-card${picked ? ' picked' : ''}${game.drawn.includes(i) ? ' fresh' : ''}`}
                    onClick={() => (game.stage === 'mulligan' ? togglePick(i) : onOpenModal?.(card))}
                    aria-pressed={game.stage === 'mulligan' ? picked : undefined}
                    title={card?.name}
                  >
                    {img ? <img src={img} alt={card?.name} draggable={false} /> : <span>{card?.name}</span>}
                    {picked && <span className="pt-back">Back</span>}
                    {game.stage === 'mulligan' && i < 9 && <span className="pt-num" aria-hidden="true">{i + 1}</span>}
                  </button>
                );
              })}
            </div>

            <section className="pt-odds" aria-label="Draw odds">
              <div className="pt-odds-head">
                <h3>Odds of seeing…</h3>
                <div className="seg" role="radiogroup" aria-label="Turn order">
                  <button role="radio" aria-checked={onPlay} className={onPlay ? 'active' : ''} onClick={() => setOnPlay(true)}>Going first</button>
                  <button role="radio" aria-checked={!onPlay} className={!onPlay ? 'active' : ''} onClick={() => setOnPlay(false)}>Going second</button>
                </div>
              </div>
              <div className="pt-odds-controls">
                <label>Cheap play at cost ≤
                  <select value={cheap} onChange={(e) => setCheap(Number(e.target.value))}>
                    {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <label>Track a card
                  <select value={track} onChange={(e) => setTrack(e.target.value)}>
                    <option value="">Choose…</option>
                    {uniqueCards.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
              </div>
              <div className="pt-table" role="table">
                <div className="pt-tr pt-th" role="row">
                  <span role="columnheader">By the start of</span>
                  {TURNS.map(t => <span key={t} role="columnheader">Turn {t}</span>)}
                </div>
                {rows.map(r => (
                  <div className="pt-tr" role="row" key={r.label}>
                    <span role="rowheader">{r.label} <em>({r.hits} in deck)</em></span>
                    {r.cells.map((p, i) => (
                      <span key={i} role="cell" className="pt-cell" style={{ '--p': p }}>{pct(p)}</span>
                    ))}
                  </div>
                ))}
              </div>
              <p className="pt-note">Before any mulligan; going second sees one extra card each turn.</p>
              <p className="pt-note pt-keys"><kbd>1</kbd>–<kbd>{rules.hand}</kbd> pick cards to send back · <kbd>Enter</kbd> keep · <kbd>D</kbd> draw · <kbd>N</kbd> new hand · <kbd>Esc</kbd> close</p>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
