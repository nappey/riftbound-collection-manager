import { ownedTotal } from '../utils/analysis';
import { timeAgo } from '../sync/timeAgo';
import Avatar from '../components/Avatar';

// A shared deck on the Shared Decks page and on its owner's profile.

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

/** `talk`: { comments, open } counts, if they're known. */
export default function DeckTile({ deck, owner, isMine, cardById, collection, foilCollection, talk, now, onOpen }) {
  const legend = cardById.get(legendOf(deck));
  const art = (deck.arts?.[legend?.id] && cardById.get(deck.arts[legend.id])?.media?.image_url) || legend?.media?.image_url;
  const stats = deckStats(deck, cardById, collection, foilCollection);
  const pct = stats.need ? Math.round((stats.have / stats.need) * 100) : 0;
  return (
    <li>
      <button className="sd-card" onClick={onOpen}>
        <span className="sd-art">{art && <img src={art} alt="" loading="lazy" />}</span>
        <span className="sd-body">
          <b className="sd-name">{deck.name || 'Untitled deck'}</b>
          <span className="sd-owner"><Avatar name={owner.name} src={owner.avatar} size={20} /> {isMine ? 'You' : owner.name} · {timeAgo(deck.updatedAt ?? owner.savedAt, now)}</span>
          <span className="sd-meter" aria-label={`You own ${stats.have} of ${stats.need} cards`}>
            <span style={{ width: `${pct}%` }} />
          </span>
          <span className="sd-own muted">You own {stats.have}/{stats.need}{legend ? ` · ${legend.name}` : ''}</span>
          {talk && (talk.comments > 0 || talk.open > 0) && (
            <span className="sd-talk">
              {talk.comments > 0 && <span>{talk.comments} comment{talk.comments === 1 ? '' : 's'}</span>}
              {talk.open > 0 && <b>{talk.open} open suggestion{talk.open === 1 ? '' : 's'}</b>}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}
