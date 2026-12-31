import { useEffect, useMemo, useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { useGame } from '../games/GameContext';
import { useSocial } from './SocialContext';
import { timeAgo } from '../sync/timeAgo';
import { ownedTotal, unitPrice } from '../utils/analysis';
import { setTradeStatus, clearTrade } from '../sync/cloud';
import { Avatar } from './FriendsHome';
import TeamGate from './TeamGate';
import './social.css';

// Team → Trades: requests to answer, requests you sent, and finished ones.
// A trade never changes anyone's collection by itself; once it's done, each
// side presses "Update my counts" to add what they got and remove what they gave.

const APPLIED_KEY = 'card-manager-applied-trades';
const readApplied = () => {
  try { return new Set(JSON.parse(localStorage.getItem(APPLIED_KEY)) ?? []); } catch { return new Set(); }
};

const STATUS_LABEL = {
  pending: 'Waiting for an answer', accepted: 'Accepted', declined: 'Declined', cancelled: 'Cancelled', completed: 'Completed',
};

const total = (m) => Object.values(m ?? {}).reduce((s, n) => s + n, 0);

function CardList({ title, map, cardById, collection, foilCollection, onOpenModal, warnShort, prices }) {
  const rows = Object.entries(map ?? {}).map(([id, n]) => ({ card: cardById.get(id), id, n }));
  let value = 0;
  for (const { card, n } of rows) {
    const each = card && prices ? unitPrice(card, prices) : null;
    if (typeof each === 'number') value += each * n;
  }
  return (
    <div className="tr-side">
      <h4>{title} <span className="muted">{total(map)} card{total(map) === 1 ? '' : 's'}{value > 0 ? ` · ~$${value.toFixed(2)}` : ''}</span></h4>
      {rows.length === 0 ? <p className="muted">Nothing</p> : (
        <ul>
          {rows.map(({ card, id, n }) => {
            const own = card ? ownedTotal(card, collection, foilCollection) : 0;
            return (
              <li key={id}>
                <span className="sd-qty">{n}</span>
                {card ? <button className="fr-link" onClick={() => onOpenModal(card)}>{card.name}</button> : <span className="muted">Unknown card</span>}
                {warnShort && card && own < n && <span className="sd-need" title={`You own ${own}`}>you have {own}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function TradeCard({ trade, social, cardById, collection, foilCollection, prices, onOpenModal, now, applied, onApply, onAct, busy }) {
  const other = trade.incoming ? trade.from : trade.to;
  const name = social.nameOf(other);
  // From my side: what I get and what I give.
  const get = trade.incoming ? trade.offers : trade.wants;
  const give = trade.incoming ? trade.wants : trade.offers;
  const s = trade.status;
  const isApplied = applied.has(trade.id);
  const canApply = (s === 'accepted' || s === 'completed') && !isApplied;
  return (
    <li className={`fr-card tr-card tr-${s}`}>
      <div className="tr-head">
        <Avatar name={name} />
        <div className="tr-title">
          <b>{trade.incoming ? `${name} → you` : `You → ${name}`}</b>
          <span className="muted">{timeAgo(trade.updatedAt || trade.createdAt, now)}</span>
        </div>
        <span className={`tr-status tr-status-${s}`}>{STATUS_LABEL[s] ?? s}</span>
      </div>
      {trade.message && <p className="tr-msg">“{trade.message}”</p>}
      <div className="tr-sides">
        <CardList title="You get" map={get} cardById={cardById} collection={collection} foilCollection={foilCollection} onOpenModal={onOpenModal} prices={prices} />
        <CardList title="You give" map={give} cardById={cardById} collection={collection} foilCollection={foilCollection} onOpenModal={onOpenModal} prices={prices} warnShort />
      </div>
      <div className="settings-actions tr-actions">
        {s === 'pending' && trade.incoming && (
          <>
            <button className="btn primary" disabled={busy} onClick={() => onAct(trade, 'accepted')}>Accept</button>
            <button className="btn ghost" disabled={busy} onClick={() => onAct(trade, 'declined')}>Decline</button>
          </>
        )}
        {s === 'pending' && !trade.incoming && (
          <button className="btn ghost" disabled={busy} onClick={() => onAct(trade, 'cancelled')}>Cancel request</button>
        )}
        {s === 'accepted' && (
          <>
            <button className="btn" disabled={busy} onClick={() => onAct(trade, 'completed')}>Mark as done</button>
            {!trade.incoming && <button className="btn ghost" disabled={busy} onClick={() => onAct(trade, 'cancelled')}>Cancel</button>}
          </>
        )}
        {canApply && (
          <button className="btn primary" onClick={() => onApply(trade, get, give)} title="Adds the cards you get and removes the cards you give">
            Update my counts
          </button>
        )}
        {isApplied && <span className="tr-applied">✓ Counts updated</span>}
        {s !== 'pending' && s !== 'accepted' && (
          <button className="btn ghost" disabled={busy} onClick={() => onAct(trade, 'clear')}>Remove</button>
        )}
      </div>
    </li>
  );
}

export default function Trades({ allCards, collection, foilCollection, prices, onAdjust, onAdjustFoil, onOpenModal, onCompose }) {
  const sync = useSync();
  const social = useSocial();
  const game = useGame();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);
  const [applied, setApplied] = useState(readApplied);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [view, setView] = useState('open');
  const cardById = useMemo(() => new Map(allCards.map((c) => [c.id, c])), [allCards]);

  if (!sync.member) return <TeamGate title="Trades" />;

  const trades = social.trades.filter((t) => t.gameId === game.id);
  const open = trades.filter((t) => t.status === 'pending' || t.status === 'accepted'
    || (t.status === 'completed' && !applied.has(t.id)));
  const history = trades.filter((t) => !open.includes(t));
  const incoming = open.filter((t) => t.incoming && t.status === 'pending');
  const rest = open.filter((t) => !incoming.includes(t));

  const act = async (trade, status) => {
    setBusy(true);
    setError(null);
    try {
      if (status === 'clear') await clearTrade(trade.id);
      else {
        const r = await setTradeStatus(trade.id, status);
        if (r === 'not_allowed' || r === 'not_found') setError('That trade changed in the meantime. Showing the latest.');
      }
    } catch (e) {
      setError(e?.message ?? String(e));
    }
    social.refresh();
    setBusy(false);
  };

  const apply = (trade, get, give) => {
    const short = Object.entries(give).filter(([id, n]) => {
      const card = cardById.get(id);
      return !card || ownedTotal(card, collection, foilCollection) < n;
    });
    if (short.length && !window.confirm(`You own fewer than you're giving of ${short.length} card${short.length === 1 ? '' : 's'}. Those counts will go to 0. Update anyway?`)) return;
    for (const [id, n] of Object.entries(get)) onAdjust(id, n);
    for (const [id, n] of Object.entries(give)) {
      // Give normal copies first, then foils.
      const normal = Math.min(n, collection[id] ?? 0);
      if (normal) onAdjust(id, -normal);
      if (n - normal > 0) onAdjustFoil(id, -(n - normal));
    }
    const next = new Set(applied).add(trade.id);
    setApplied(next);
    try { localStorage.setItem(APPLIED_KEY, JSON.stringify([...next].slice(-500))); } catch { /* storage full */ }
  };

  const card = (t) => (
    <TradeCard key={t.id} trade={t} social={social} cardById={cardById}
      collection={collection} foilCollection={foilCollection} prices={prices} onOpenModal={onOpenModal}
      now={now} applied={applied} onApply={apply} onAct={act} busy={busy} />
  );

  return (
    <div className="fr-page">
      <div className="fr-head">
        <div>
          <h1>Trades</h1>
          <p className="muted">Collections only change when you press Update my counts.</p>
        </div>
        <div className="fr-head-actions">
          <div className="seg">
            <button className={view === 'open' ? 'active' : ''} onClick={() => setView('open')}>Open{open.length ? ` (${open.length})` : ''}</button>
            <button className={view === 'history' ? 'active' : ''} onClick={() => setView('history')}>History</button>
          </div>
          {social.members.length > 0 && <button className="btn primary" onClick={() => onCompose({})}>New trade</button>}
        </div>
      </div>
      {error && <div className="settings-error">{error}</div>}

      {view === 'open' ? (
        open.length === 0 ? (
          <div className="fr-card fr-empty-card">
            <p><b>No open trades.</b></p>
            <p className="settings-note">
              {social.members.length === 0
                ? 'No one else from the server has signed in yet.'
                : 'Start one with New trade, or from the matches on a teammate\'s collection.'}
            </p>
          </div>
        ) : (
          <>
            {incoming.length > 0 && (
              <>
                <h2 className="fr-section-title">Needs your answer</h2>
                <ul className="tr-list">{incoming.map(card)}</ul>
              </>
            )}
            {rest.length > 0 && (
              <>
                <h2 className="fr-section-title">In progress</h2>
                <ul className="tr-list">{rest.map(card)}</ul>
              </>
            )}
          </>
        )
      ) : history.length === 0 ? (
        <div className="fr-card fr-empty-card"><p className="settings-note">Finished, declined and cancelled trades show up here.</p></div>
      ) : (
        <ul className="tr-list">{history.map(card)}</ul>
      )}
    </div>
  );
}
