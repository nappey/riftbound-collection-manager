import { useEffect, useMemo, useRef, useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { useGame } from '../games/GameContext';
import { useModalFocus } from '../hooks/useModalFocus';
import { ownedTotal } from '../utils/analysis';
import { timeAgo } from '../sync/timeAgo';
import { Avatar } from './FriendsHome';
import TeamGate from './TeamGate';
import '../components/modals.css';
import './social.css';

// Team → Decks: every deck a teammate chose to share, with how much of
// it you already own. Open one to read the list, copy it into your own decks,
// or ask its owner for the cards you're missing.

const sum = (m) => Object.values(m ?? {}).reduce((s, n) => s + (n > 0 ? n : 0), 0);
const legendOf = (d) => d.legendIds?.[0] ?? d.legendId ?? null;

function deckStats(deck, cardById, collection, foilCollection) {
  let have = 0, need = 0;
  const missing = {};
  for (const [id, qty] of Object.entries(deck.main ?? {})) {
    const card = cardById.get(id);
    if (!card || qty <= 0) continue;
    need += qty;
    const own = Math.min(qty, ownedTotal(card, collection, foilCollection));
    have += own;
    if (own < qty) missing[id] = qty - own;
  }
  return { have, need, missing };
}

const TYPE_ORDER = ['Champion', 'Unit', 'Spell', 'Gear', 'Battlefield'];
function groupByType(map, cardById) {
  const groups = new Map();
  for (const [id, qty] of Object.entries(map ?? {})) {
    const card = cardById.get(id);
    if (!card || qty <= 0) continue;
    const t = card.classification?.supertype === 'Champion' ? 'Champion' : card.classification?.type ?? 'Other';
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push({ card, qty });
  }
  const rank = (t) => (TYPE_ORDER.indexOf(t) + 1 || 99);
  return [...groups.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]))
    .map(([type, rows]) => [type, rows.sort((a, b) => (a.card.attributes?.energy ?? 0) - (b.card.attributes?.energy ?? 0) || a.card.name.localeCompare(b.card.name))]);
}

function DeckViewer({ entry, cardById, collection, foilCollection, onClose, onCopy, onAsk, onOpenModal }) {
  const ref = useRef(null);
  useModalFocus(ref);
  const { deck, owner } = entry;
  const stats = deckStats(deck, cardById, collection, foilCollection);
  const legend = cardById.get(legendOf(deck));
  const sections = [['Main deck', deck.main], ['Sideboard', deck.sideboard], ['Bench', deck.bench]].filter(([, m]) => sum(m) > 0);
  const missingCount = sum(stats.missing);
  return (
    <div className="pt-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pt-dialog sd-dialog" role="dialog" aria-modal="true" aria-label={deck.name} tabIndex={-1} ref={ref}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <header className="pt-head">
          <div>
            <h2>{deck.name || 'Untitled deck'}</h2>
            <p>
              {owner.name}'s deck{legend ? ` · ${legend.name}` : ''} · you own {stats.have} of {stats.need} main-deck cards
            </p>
          </div>
          <button className="pt-x" onClick={onClose} aria-label="Close">✕</button>
        </header>
        {deck.description && <p className="sd-desc">{deck.description}</p>}
        <div className="sd-lists">
          {sections.map(([title, map]) => (
            <section key={title} className="sd-section">
              <h3>{title} <span className="muted">{sum(map)}</span></h3>
              {groupByType(map, cardById).map(([type, rows]) => (
                <div key={type} className="sd-group">
                  <h4>{type} <span className="muted">{rows.reduce((s, r) => s + r.qty, 0)}</span></h4>
                  <ul>
                    {rows.map(({ card, qty }) => {
                      const own = ownedTotal(card, collection, foilCollection);
                      const short = title === 'Main deck' ? Math.max(0, qty - own) : 0;
                      return (
                        <li key={card.id} className={short ? 'short' : ''}>
                          <span className="sd-qty">{qty}</span>
                          <button className="fr-link" onClick={() => onOpenModal(card)}>{card.name}</button>
                          {short > 0 && <span className="sd-need" title={`You own ${own}`}>need {short}</span>}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </section>
          ))}
        </div>
        <div className="settings-actions tc-actions">
          {missingCount > 0 && (
            <button className="btn" onClick={() => onAsk(entry, stats.missing)}>Ask {owner.name} for missing cards</button>
          )}
          <button className="btn primary" onClick={() => onCopy(entry)}>Copy to my decks</button>
        </div>
      </div>
    </div>
  );
}

export default function SharedDecks({ allCards, collection, foilCollection, onOpenModal, onCopyDeck, onCompose }) {
  const sync = useSync();
  const game = useGame();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [open, setOpen] = useState(null);
  const cardById = useMemo(() => new Map(allCards.map((c) => [c.id, c])), [allCards]);

  const entries = useMemo(() => sync.friends
    .flatMap((owner) => (owner.games?.[game.id]?.decks ?? []).map((deck) => ({ deck, owner })))
    .sort((a, b) => (b.deck.sharedAt ?? b.deck.updatedAt ?? 0) - (a.deck.sharedAt ?? a.deck.updatedAt ?? 0)),
  [sync.friends, game.id]);
  const owners = [...new Map(entries.map((e) => [e.owner.id, e.owner])).values()];
  const shown = ownerFilter === 'all' ? entries : entries.filter((e) => e.owner.id === ownerFilter);

  // Prefill a trade with the missing cards the owner actually has.
  const ask = (entry, missing) => {
    const g = entry.owner.games?.[game.id] ?? {};
    const wants = {};
    for (const [id, n] of Object.entries(missing)) {
      const card = cardById.get(id);
      const theirs = card ? ownedTotal(card, g.collection ?? {}, g.foil ?? {}) : 0;
      if (theirs > 0) wants[id] = Math.min(n, theirs);
    }
    setOpen(null);
    onCompose({ to: entry.owner.id, wants });
  };

  if (!sync.member) return <TeamGate title="Shared decks" />;

  return (
    <div className="fr-page">
      <div className="fr-head">
        <div>
          <h1>Shared decks</h1>
          <p className="muted">Decks your teammates share. Share your own with the Share button in the deck builder.</p>
        </div>
        {owners.length > 1 && (
          <div className="seg">
            <button className={ownerFilter === 'all' ? 'active' : ''} onClick={() => setOwnerFilter('all')}>Everyone</button>
            {owners.map((o) => (
              <button key={o.id} className={ownerFilter === o.id ? 'active' : ''} onClick={() => setOwnerFilter(o.id)}>{o.name}</button>
            ))}
          </div>
        )}
      </div>

      {shown.length === 0 ? (
        <div className="fr-card fr-empty-card">
          <p><b>No shared decks yet.</b></p>
          <p className="settings-note">
            {sync.friends.length === 0
              ? 'No one else from the server has synced yet.'
              : 'When a teammate turns on Share for a deck, it shows up here.'}
          </p>
        </div>
      ) : (
        <ul className="sd-grid">
          {shown.map((entry) => {
            const { deck, owner } = entry;
            const legend = cardById.get(legendOf(deck));
            const art = (deck.arts?.[legend?.id] && cardById.get(deck.arts[legend.id])?.media?.image_url) || legend?.media?.image_url;
            const stats = deckStats(deck, cardById, collection, foilCollection);
            const pct = stats.need ? Math.round((stats.have / stats.need) * 100) : 0;
            return (
              <li key={`${owner.id}-${deck.id}`}>
                <button className="sd-card" onClick={() => setOpen(entry)}>
                  <span className="sd-art">{art && <img src={art} alt="" loading="lazy" />}</span>
                  <span className="sd-body">
                    <b className="sd-name">{deck.name || 'Untitled deck'}</b>
                    <span className="sd-owner"><Avatar name={owner.name} size={20} /> {owner.name} · {timeAgo(deck.updatedAt ?? owner.savedAt, now)}</span>
                    <span className="sd-meter" aria-label={`You own ${stats.have} of ${stats.need} cards`}>
                      <span style={{ width: `${pct}%` }} />
                    </span>
                    <span className="sd-own muted">You own {stats.have}/{stats.need}{legend ? ` · ${legend.name}` : ''}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {open && (
        <DeckViewer
          entry={open}
          cardById={cardById}
          collection={collection}
          foilCollection={foilCollection}
          onClose={() => setOpen(null)}
          onCopy={(e) => { setOpen(null); onCopyDeck(e); }}
          onAsk={ask}
          onOpenModal={onOpenModal}
        />
      )}
    </div>
  );
}
