import { useEffect, useMemo, useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { useGame } from '../games/GameContext';
import { useSocial } from './SocialContext';
import { countPosts } from '../sync/cloud';
import { ownedTotal } from '../utils/analysis';
import { timeAgo } from '../sync/timeAgo';
import Avatar from '../components/Avatar';
import DeckWorkspace from './DeckWorkspace';
import TeamGate from './TeamGate';
import './social.css';
import { usePlace } from '../hooks/usePlace';

// Team → Decks: every deck you or a teammate chose to share, with how much of
// it you already own. Each opens as a workspace (DeckWorkspace.jsx) where the
// team comments on it and suggests cards.

const legendOf = (d) => d.legendIds?.[0] ?? d.legendId ?? null;

function deckStats(deck, cardById, collection, foilCollection) {
  let have = 0, need = 0;
  for (const [id, qty] of Object.entries(deck.main ?? {})) {
    const card = cardById.get(id);
    if (!card || qty <= 0) continue;
    need += qty;
    const own = Math.min(qty, ownedTotal(card, collection, foilCollection));
    have += own;
  }
  return { have, need };
}

export default function SharedDecks({ me, myDecks, allCards, collection, foilCollection, onOpenModal, onCopyDeck, onOpenDeck, onUpdateDeck }) {
  const sync = useSync();
  const game = useGame();
  const social = useSocial();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);
  const [ownerFilter, setOwnerFilter] = usePlace('shared-owner', 'all');
  const [open, setOpen] = usePlace('shared-deck', null); // `owner id/deck id`, so the workspace follows edits
  const cardById = useMemo(() => new Map(allCards.map((c) => [c.id, c])), [allCards]);

  const entries = useMemo(() => (me ? [me, ...sync.friends] : sync.friends)
    .flatMap((owner) => (owner.games?.[game.id]?.decks ?? []).map((deck) => ({ deck, owner })))
    .sort((a, b) => (b.deck.sharedAt ?? b.deck.updatedAt ?? 0) - (a.deck.sharedAt ?? a.deck.updatedAt ?? 0)),
  [me, sync.friends, game.id]);
  const isMine = (owner) => !!me && owner.id === me.id;
  const owners = [...new Map(entries.map((e) => [e.owner.id, e.owner])).values()];
  // Someone who stops sharing drops out of the filter; show everyone again.
  const filter = owners.some((o) => o.id === ownerFilter) ? ownerFilter : 'all';
  const shown = filter === 'all' ? entries : entries.filter((e) => e.owner.id === filter);

  const keyOf = (e) => `${e.owner.id}/${e.deck.id}`;
  const openEntry = open && entries.find((e) => keyOf(e) === open);

  // Comment counts on the tiles: fetched when the grid appears, not polled.
  const [counts, setCounts] = useState(() => new Map());
  const gridShown = social.enabled && !openEntry;
  useEffect(() => {
    if (!gridShown) return undefined;
    let live = true;
    countPosts(game.id).then((m) => { if (live) setCounts(m); }).catch(() => { /* tiles just show no counts */ });
    return () => { live = false; };
  }, [gridShown, game.id]);

  if (!sync.member) return <TeamGate title="Shared decks" />;

  if (openEntry) {
    return (
      <DeckWorkspace
        key={open}
        entry={openEntry}
        me={me}
        isMine={isMine(openEntry.owner)}
        myDeck={isMine(openEntry.owner) ? myDecks.find((d) => d.id === openEntry.deck.id) : null}
        cardById={cardById}
        allCards={allCards}
        collection={collection}
        foilCollection={foilCollection}
        onBack={() => setOpen(null)}
        onCopy={onCopyDeck}
        onEdit={onOpenDeck}
        onUpdateDeck={onUpdateDeck}
        onOpenModal={onOpenModal}
      />
    );
  }

  return (
    <div className="fr-page">
      <div className="fr-head">
        <div>
          <h1>Shared decks</h1>
          <p className="muted">Open one to comment on it or suggest cards. Share yours from a deck's ⋯ menu.</p>
        </div>
        {owners.length > 1 && (
          <div className="seg">
            <button className={filter === 'all' ? 'active' : ''} onClick={() => setOwnerFilter('all')}>Everyone</button>
            {owners.map((o) => (
              <button key={o.id} className={filter === o.id ? 'active' : ''} onClick={() => setOwnerFilter(o.id)}>{isMine(o) ? 'You' : o.name}</button>
            ))}
          </div>
        )}
      </div>

      {shown.length === 0 ? (
        <div className="fr-card fr-empty-card">
          <p><b>No shared decks yet.</b></p>
          <p className="settings-note">
            When you or a teammate turns on Share for a deck, it shows up here.
          </p>
        </div>
      ) : (
        <ul className="sd-grid">
          {shown.map((entry) => {
            const { deck, owner } = entry;
            const legend = cardById.get(legendOf(deck));
            const art = (deck.arts?.[legend?.id] && cardById.get(deck.arts[legend.id])?.media?.image_url) || legend?.media?.image_url;
            const stats = deckStats(deck, cardById, collection, foilCollection);
            const n = counts.get(keyOf(entry));
            const pct = stats.need ? Math.round((stats.have / stats.need) * 100) : 0;
            return (
              <li key={`${owner.id}-${deck.id}`}>
                <button className="sd-card" onClick={() => setOpen(keyOf(entry))}>
                  <span className="sd-art">{art && <img src={art} alt="" loading="lazy" />}</span>
                  <span className="sd-body">
                    <b className="sd-name">{deck.name || 'Untitled deck'}</b>
                    <span className="sd-owner"><Avatar name={owner.name} src={owner.avatar} size={20} /> {isMine(owner) ? 'You' : owner.name} · {timeAgo(deck.updatedAt ?? owner.savedAt, now)}</span>
                    <span className="sd-meter" aria-label={`You own ${stats.have} of ${stats.need} cards`}>
                      <span style={{ width: `${pct}%` }} />
                    </span>
                    <span className="sd-own muted">You own {stats.have}/{stats.need}{legend ? ` · ${legend.name}` : ''}</span>
                    {n && (n.comments > 0 || n.open > 0) && (
                      <span className="sd-talk">
                        {n.comments > 0 && <span>{n.comments} comment{n.comments === 1 ? '' : 's'}</span>}
                        {n.open > 0 && <b>{n.open} open suggestion{n.open === 1 ? '' : 's'}</b>}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
