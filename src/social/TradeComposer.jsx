import { useMemo, useRef, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { ownedTotal } from '../utils/analysis';
import { sendTrade } from '../sync/cloud';
import '../components/modals.css';
import './social.css';

// New trade request: pick a teammate, the cards you'd like from them and the
// cards you'd give, and an optional note. Opened from Friends → Trades or
// prefilled from the trade matches on a teammate's collection.

const MAX_RESULTS = 8;

function CardSide({ title, hint, picked, setPicked, pool, cardById, ownerLabel }) {
  const [q, setQ] = useState('');
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return pool.filter(({ card }) => card.name.toLowerCase().includes(s) && !(card.id in picked)).slice(0, MAX_RESULTS);
  }, [q, pool, picked]);
  const have = new Map(pool.map((r) => [r.card.id, r.n]));
  const set = (id, n) => setPicked((p) => {
    const next = { ...p };
    if (n <= 0) delete next[id]; else next[id] = n;
    return next;
  });
  const entries = Object.entries(picked).map(([id, n]) => ({ card: cardById.get(id), id, n })).filter((e) => e.card);
  return (
    <section className="tc-side">
      <h3>{title}</h3>
      <p className="tc-hint">{hint}</p>
      <input className="settings-input tc-search" value={q} onChange={(e) => setQ(e.target.value)}
        placeholder={`Search ${ownerLabel} cards…`} aria-label={`Search ${ownerLabel} cards`} />
      {results.length > 0 && (
        <ul className="tc-results">
          {results.map(({ card, n }) => (
            <li key={card.id}>
              <button onClick={() => { set(card.id, 1); setQ(''); }}>
                <span>{card.name}</span><span className="muted">{ownerLabel === 'your' ? 'you have' : 'they have'} {n}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul className="tc-picked">
        {entries.length ? entries.map(({ card, id, n }) => (
          <li key={id}>
            {card.media?.image_url && <img src={card.media.image_url} alt="" loading="lazy" />}
            <span className="tc-name">{card.name}<small className="muted">{ownerLabel === 'your' ? 'you have' : 'they have'} {have.get(id) ?? 0}</small></span>
            <span className="tc-qty">
              <button onClick={() => set(id, n - 1)} aria-label={`One fewer ${card.name}`}>−</button>
              <b>{n}</b>
              <button onClick={() => set(id, Math.min(9, n + 1))} aria-label={`One more ${card.name}`}>+</button>
            </span>
          </li>
        )) : <li className="tc-empty">Nothing yet</li>}
      </ul>
    </section>
  );
}

export default function TradeComposer({
  friends, friendData, allCards, gameId, collection, foilCollection, initial = {}, onClose, onSent,
}) {
  const ref = useRef(null);
  useModalFocus(ref);
  const [to, setTo] = useState(initial.to ?? friends[0]?.id ?? '');
  const [wants, setWants] = useState(initial.wants ?? {});
  const [offers, setOffers] = useState(initial.offers ?? {});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const cardById = useMemo(() => new Map(allCards.map((c) => [c.id, c])), [allCards]);

  const owned = (normal, foil) => allCards
    .map((card) => ({ card, n: ownedTotal(card, normal ?? {}, foil ?? {}) }))
    .filter((r) => r.n > 0);
  const theirs = friendData.find((f) => f.id === to)?.games?.[gameId] ?? {};
  const theirPool = owned(theirs.collection, theirs.foil);
  const myPool = owned(collection, foilCollection);
  const name = friends.find((f) => f.id === to)?.name ?? 'them';
  const empty = !Object.keys(wants).length && !Object.keys(offers).length;

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await sendTrade({ to, gameId, wants, offers, message: message.trim() });
      onSent?.();
      onClose();
    } catch (e) {
      setError(e?.message ?? String(e));
      setBusy(false);
    }
  };

  return (
    <div className="pt-overlay tc-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pt-dialog tc-dialog" role="dialog" aria-modal="true" aria-label="New trade request" tabIndex={-1} ref={ref}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <header className="pt-head">
          <div><h2>New trade request</h2><p>They can accept or decline. Nothing changes in either collection until you both update your counts.</p></div>
          <button className="pt-x" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <label className="tc-to">
          <span>Trade with</span>
          <select className="settings-input" value={to} onChange={(e) => { setTo(e.target.value); setWants({}); }}>
            {friends.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <div className="tc-sides">
          <CardSide title={`You ask ${name} for`} hint="Cards from their collection." picked={wants} setPicked={setWants}
            pool={theirPool} cardById={cardById} ownerLabel="their" />
          <CardSide title="You give" hint="Cards from your collection." picked={offers} setPicked={setOffers}
            pool={myPool} cardById={cardById} ownerLabel="your" />
        </div>
        <label className="tc-msg">
          <span>Note (optional)</span>
          <textarea className="settings-input" rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)}
            placeholder="e.g. Can swap at Friday's locals" />
        </label>
        {error && <div className="settings-error">{error}</div>}
        <div className="settings-actions tc-actions">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || empty || !to} onClick={send}>{busy ? 'Sending…' : `Send to ${name}`}</button>
        </div>
      </div>
    </div>
  );
}
