import { useEffect, useMemo, useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { useGame } from '../games/GameContext';
import { useSocial } from './SocialContext';
import { timeAgo } from '../sync/timeAgo';
import { ownedTotal, cardTarget } from '../utils/analysis';
import { friendActivity, markSeen } from './activity';
import TeamGate from './TeamGate';
import './social.css';

// Team → Home: trades to answer, what changed since last time, and everyone
// at a glance. Website only (signed in with Discord, member of the server).

const initials = (name) => (name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

export function Avatar({ name, size = 32 }) {
  // A stable hue per name, so each friend keeps their colour everywhere.
  let h = 0;
  for (const ch of name || '') h = (h * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span className="fr-avatar" style={{ '--h': h, width: size, height: size, fontSize: size * 0.38 }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

function CardChips({ ids, cardById, onOpenModal, counts }) {
  return (
    <span className="fr-chips">
      {ids.map((id) => {
        const card = cardById.get(id);
        if (!card) return null;
        return (
          <button key={id} className="fr-chip" onClick={() => onOpenModal(card)} title={`View ${card.name}`}>
            {counts?.[id] > 1 && <b>{counts[id]}×</b>} {card.name}
          </button>
        );
      })}
    </span>
  );
}

export default function FriendsHome({ allCards, lookingFor, onOpenModal, onNavigate, onCompose }) {
  const sync = useSync();
  const social = useSocial();
  const game = useGame();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);
  const cardById = useMemo(() => new Map(allCards.map((c) => [c.id, c])), [allCards]);
  const friends = sync.friends;

  // Changes since the last visit: worked out once per visit (and whenever new
  // friend data arrives), then remembered so the next visit starts fresh.
  const [seenKey, setSeenKey] = useState(null);
  const dataKey = friends.map((f) => `${f.id}:${f.savedAt}`).join('|');
  const [activity, setActivity] = useState([]);
  if (allCards.length && dataKey !== seenKey) {
    setSeenKey(dataKey);
    setActivity((prev) => {
      const fresh = friendActivity(friends, game.id, cardById);
      // Keep what was already shown this visit for friends with nothing newer.
      const ids = new Set(fresh.map((a) => a.friend.id));
      return [...fresh, ...prev.filter((a) => !ids.has(a.friend.id))];
    });
  }
  useEffect(() => {
    if (seenKey && allCards.length) markSeen(friends, game.id, cardById);
  }, [seenKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cards on your looking-for list that teammates have spares of.
  const matches = useMemo(() => {
    let cards = 0;
    const byFriend = new Map();
    for (const id of Object.keys(lookingFor).filter((k) => lookingFor[k])) {
      const card = cardById.get(id);
      if (!card) continue;
      let any = false;
      for (const f of friends) {
        const g = f.games?.[game.id] ?? {};
        const spare = ownedTotal(card, g.collection ?? {}, g.foil ?? {}) - cardTarget(card);
        if (spare > 0 || g.uft?.[id]) { any = true; byFriend.set(f.id, (byFriend.get(f.id) ?? 0) + 1); }
      }
      if (any) cards++;
    }
    return { cards, byFriend };
  }, [lookingFor, friends, cardById, game.id]);

  if (!sync.member) return <TeamGate title="Team" />;

  const { members, incomingTrades } = social;
  // Everyone in the server who has signed in; their data once they've synced.
  const dataOf = new Map(friends.map((f) => [f.id, f]));
  const sharedDeckCount = friends.reduce((n, f) => n + (f.games?.[game.id]?.decks?.length ?? 0), 0);

  return (
    <div className="fr-page">
      <div className="fr-head">
        <div>
          <h1>Team</h1>
          <p className="muted">
            {members.length} other member{members.length === 1 ? '' : 's'}
            {sharedDeckCount > 0 && <> · {sharedDeckCount} shared deck{sharedDeckCount === 1 ? '' : 's'}</>}
          </p>
        </div>
        {members.length > 0 && <button className="btn primary" onClick={() => onCompose({})}>New trade</button>}
      </div>

      <div className="fr-grid">
        <div className="fr-main">
          {incomingTrades.length > 0 && (
            <section className="fr-card fr-attention" aria-label="Needs your answer">
              <h2>Needs your answer</h2>
              {incomingTrades.map((t) => (
                <div key={t.id} className="fr-row">
                  <Avatar name={social.nameOf(t.from)} />
                  <span className="fr-row-text">
                    <b>{social.nameOf(t.from)}</b> sent a trade request
                    <span className="muted"> · {timeAgo(t.createdAt, now)}</span>
                  </span>
                  <button className="btn" onClick={() => onNavigate('friends-trades')}>Review</button>
                </div>
              ))}
            </section>
          )}

          {matches.cards > 0 && (
            <section className="fr-card fr-callout">
              <div>
                <b>{matches.cards} card{matches.cards === 1 ? '' : 's'}</b> on your looking-for list
                {matches.cards === 1 ? ' is' : ' are'} available from teammates.
              </div>
              <button className="btn" onClick={() => onNavigate('friends')}>See trade matches</button>
            </section>
          )}

          <section className="fr-card">
            <h2>What's new</h2>
            {friends.length === 0 ? (
              <p className="settings-note">When teammates sign in and sync, their new cards, wants and decks show up here.</p>
            ) : activity.length === 0 ? (
              <p className="settings-note">Nothing new since you last looked.</p>
            ) : (
              <ol className="fr-feed">
                {activity.map((a) => (
                  <li key={a.friend.id} className="fr-feed-item">
                    <Avatar name={a.friend.name} />
                    <div className="fr-feed-body">
                      <div className="fr-feed-head">
                        <b>{a.friend.name}</b>
                        <span className="muted">{a.first ? 'joined the team' : `updated ${timeAgo(a.friend.savedAt, now)}`}</span>
                      </div>
                      {a.addedTotal > 0 && (
                        <div className="fr-feed-line">
                          Added {a.addedTotal} card{a.addedTotal === 1 ? '' : 's'}
                          <CardChips ids={a.added.map((x) => x.id)} counts={Object.fromEntries(a.added.map((x) => [x.id, x.n]))} cardById={cardById} onOpenModal={onOpenModal} />
                        </div>
                      )}
                      {a.wants.length > 0 && (
                        <div className="fr-feed-line">
                          Now looking for
                          <CardChips ids={a.wants} cardById={cardById} onOpenModal={onOpenModal} />
                        </div>
                      )}
                      {a.spares.length > 0 && (
                        <div className="fr-feed-line">
                          Up for trade
                          <CardChips ids={a.spares} cardById={cardById} onOpenModal={onOpenModal} />
                        </div>
                      )}
                      {[...a.newDecks.map((d) => ['Shared', d]), ...a.updatedDecks.map((d) => ['Updated', d])].map(([verb, d]) => (
                        <div key={d.id} className="fr-feed-line">
                          {verb} deck <button className="fr-link" onClick={() => onNavigate('friends-decks')}>{d.name}</button>
                        </div>
                      ))}
                      {a.removedTotal > 0 && !a.addedTotal && (
                        <div className="fr-feed-line muted">Removed {a.removedTotal} card{a.removedTotal === 1 ? '' : 's'}</div>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        <aside className="fr-side">
          <section className="fr-card">
            <h2>Members</h2>
            {members.length === 0 ? (
              <p className="settings-note">No one else from the server has signed in yet. Share the site's link in Discord.</p>
            ) : (
              <ul className="fr-people">
                {members.map((mem) => {
                  const f = dataOf.get(mem.id) ?? { id: mem.id, name: mem.name, savedAt: null };
                  const g = f.games?.[game.id] ?? {};
                  const unique = [...new Set([...Object.keys(g.collection ?? {}), ...Object.keys(g.foil ?? {})])]
                    .filter((id) => { const c = cardById.get(id); return c && ownedTotal(c, g.collection ?? {}, g.foil ?? {}) > 0; }).length;
                  const decks = g.decks?.length ?? 0;
                  const m = matches.byFriend.get(f.id) ?? 0;
                  return (
                    <li key={f.id} className="fr-person">
                      <Avatar name={f.name} size={36} />
                      <div className="fr-person-body">
                        <b>{mem.name}</b>
                        <span className="muted">
                          {f.savedAt
                            ? <>{unique} card{unique === 1 ? '' : 's'}{decks ? ` · ${decks} deck${decks === 1 ? '' : 's'}` : ''} · active {timeAgo(f.savedAt, now)}</>
                            : 'Hasn\'t synced yet'}
                        </span>
                        {m > 0 && <span className="fr-match">Has {m} card{m === 1 ? '' : 's'} you want</span>}
                      </div>
                      <div className="fr-person-actions">
                        {f.savedAt && <button className="btn ghost" onClick={() => onNavigate('friends', f.id)}>Collection</button>}
                        <button className="btn ghost" onClick={() => onCompose({ to: f.id })}>Trade</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
