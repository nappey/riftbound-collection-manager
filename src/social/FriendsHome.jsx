import { useEffect, useMemo, useState } from 'react';
import CardImg from '../components/CardImg';
import { useSync } from '../sync/SyncContext';
import { useGame } from '../games/GameContext';
import { useSocial } from './SocialContext';
import { timeAgo } from '../sync/timeAgo';
import { scrollToTop, usePlace } from '../hooks/usePlace';
import { heldOf, swapsFor, wantedBoard } from '../utils/team';
import { friendActivity, markSeen } from './activity';
import Avatar from '../components/Avatar';
import LiveMatches, { LiveMatch, LiveTag } from './LiveMatches';
import MemberProfile from './MemberProfile';
import TeamGate from './TeamGate';
import './social.css';

// Team → Members: everyone at a glance, what you could do for each other, and
// what changed since last time. Clicking someone opens their profile. Website
// only (signed in with Discord, member of the server).

const THUMBS = 8; // card pictures per line in the feed
const NONE = [];
const NOBODY = { collection: {}, foil: {}, lf: {}, uft: {} };

function CardThumbs({ ids, cardById, onOpenModal, counts, total = ids.length }) {
  const shown = ids.filter((id) => cardById.has(id)).slice(0, THUMBS);
  return (
    <span className="fr-thumbs">
      {shown.map((id) => {
        const card = cardById.get(id);
        const n = counts?.[id] ?? 1;
        return (
          <button key={id} className="fr-thumb" onClick={() => onOpenModal(card)} title={card.name} aria-label={`${n > 1 ? `${n} ` : ''}${card.name}`}>
            {card.media?.image_url ? <CardImg src={card.media.image_url} w={140} /> : <span>{card.name}</span>}
            {n > 1 && <b>{n}</b>}
          </button>
        );
      })}
      {total > shown.length && <span className="muted">+{total - shown.length} other{total - shown.length === 1 ? '' : 's'}</span>}
    </span>
  );
}

export default function FriendsHome({ me, mine, people, allCards, cardById, prices, onOpenModal, onOpenDeck, onOpenWanted }) {
  const sync = useSync();
  const social = useSocial();
  const game = useGame();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);
  const { setWatching } = social;
  useEffect(() => { setWatching('members'); return () => setWatching(null); }, [setWatching]);
  const [openId, setOpenId] = usePlace('team-member', null);
  const friends = sync.friends;
  const show = (id) => { setOpenId(id); scrollToTop(); };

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

  // What you and each teammate have for the other, from both wanted lists.
  const swaps = useMemo(() => new Map(mine ? people.map((p) => [p.id, {
    forYou: swapsFor(p, mine, allCards).wanted.length,
    forThem: swapsFor(mine, p, allCards).wanted.length,
  }]) : []), [people, mine, allCards]);
  const board = useMemo(() => (mine ? wantedBoard([mine, ...people], cardById, mine.id) : []), [mine, people, cardById]);

  if (!sync.member) return <TeamGate title="Team" />;

  // Everyone in the server who has signed in, you first; their data once they've synced.
  const others = social.members;
  const members = me ? [{ id: me.id, name: me.name, avatar: me.avatar }, ...others] : others;
  const dataOf = new Map((me ? [me, ...friends] : friends).map((f) => [f.id, f]));
  const personOf = new Map((mine ? [mine, ...people] : people).map((p) => [p.id, p]));
  const decksOf = (id) => dataOf.get(id)?.games?.[game.id]?.decks ?? [];
  const sharedDeckCount = members.reduce((n, m) => n + decksOf(m.id).length, 0);

  // Who's at an event right now.
  const liveOf = new Map(social.live.map((l) => [l.userId, l]));
  const liveRows = members.filter((m) => liveOf.has(m.id)).map((m) => ({ live: liveOf.get(m.id), person: m, isMe: m.id === me?.id }));

  const opened = mine && members.find((m) => m.id === openId);
  if (opened) {
    return (
      <MemberProfile
        key={opened.id}
        person={{ ...NOBODY, ...personOf.get(opened.id), ...opened }}
        me={mine} isMe={opened.id === mine.id} savedAt={dataOf.get(opened.id)?.savedAt ?? null}
        decks={decksOf(opened.id)} results={dataOf.get(opened.id)?.games?.[game.id]?.results ?? NONE} cards={allCards} cardById={cardById} prices={prices} now={now}
        live={liveOf.has(opened.id) && <LiveMatch live={liveOf.get(opened.id)} person={opened} isMe={opened.id === mine.id} cardById={cardById} now={now} />}
        onBack={() => show(null)} onOpenDeck={(deckId) => onOpenDeck(opened.id, deckId)} onOpenModal={onOpenModal}
      />
    );
  }

  const canHelp = board.filter((r) => r.youCanHelp).length;
  const canGet = board.filter((r) => r.forYou && r.spare.length > 0).length;
  return (
    <div className="fr-page">
      <div className="fr-head">
        <div>
          <h1>Team</h1>
          <p className="muted">
            {members.length} member{members.length === 1 ? '' : 's'}
            {sharedDeckCount > 0 && <> · {sharedDeckCount} shared deck{sharedDeckCount === 1 ? '' : 's'}</>}
          </p>
        </div>
      </div>

      <LiveMatches rows={liveRows} cardById={cardById} now={now} onOpen={show} />

      {(canHelp > 0 || canGet > 0) && (
        <div className="tm-calls">
          {canGet > 0 && <button onClick={() => onOpenWanted('mine')}><b>{canGet}</b> card{canGet === 1 ? '' : 's'} you want, a teammate can spare ›</button>}
          {canHelp > 0 && <button onClick={() => onOpenWanted('help')}><b>{canHelp}</b> card{canHelp === 1 ? '' : 's'} teammates want, you can spare ›</button>}
        </div>
      )}

      <ul className="tm-grid">
        {members.map((mem) => {
          const isMe = mem.id === me?.id;
          const savedAt = dataOf.get(mem.id)?.savedAt ?? null;
          const person = personOf.get(mem.id);
          const unique = person ? allCards.filter((c) => heldOf(c, person) > 0).length : 0;
          const decks = decksOf(mem.id).length;
          const s = swaps.get(mem.id);
          return (
            <li key={mem.id}>
              <button className="tm-card" onClick={() => show(mem.id)}>
                <Avatar name={mem.name} src={mem.avatar} size={44} />
                <span className="tm-body">
                  <b>{mem.name}{isMe && <span className="fr-you">You</span>}</b>
                  {liveOf.has(mem.id) && <LiveTag />}
                  <span className="muted">
                    {savedAt || isMe ? <>{unique} card{unique === 1 ? '' : 's'}{decks ? ` · ${decks} deck${decks === 1 ? '' : 's'}` : ''}</> : "Hasn't synced yet"}
                  </span>
                  {savedAt && !isMe && <span className="muted">Active {timeAgo(savedAt, now)}</span>}
                  {(s?.forYou > 0 || s?.forThem > 0) && (
                    <span className="fr-match">
                      {[s.forYou > 0 && `Has ${s.forYou} you want`, s.forThem > 0 && `wants ${s.forThem} you can spare`].filter(Boolean).join(' · ').replace(/^w/, 'W')}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {others.length === 0 && (
        <p className="settings-note">No one else from the server has signed in yet. Share the site's link in Discord.</p>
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
                <Avatar name={a.friend.name} src={a.friend.avatar} />
                <div className="fr-feed-body">
                  <div className="fr-feed-head">
                    <button className="fr-link" onClick={() => show(a.friend.id)}><b>{a.friend.name}</b></button>
                    <span className="muted">{a.first ? 'joined the team' : `updated ${timeAgo(a.friend.savedAt, now)}`}</span>
                  </div>
                  {a.addedTotal > 0 && (
                    <div className="fr-feed-line">
                      Added {a.addedTotal} card{a.addedTotal === 1 ? '' : 's'}
                      <CardThumbs total={a.addedKinds} ids={a.added.map((x) => x.id)} counts={Object.fromEntries(a.added.map((x) => [x.id, x.n]))} cardById={cardById} onOpenModal={onOpenModal} />
                    </div>
                  )}
                  {a.wants.length > 0 && (
                    <div className="fr-feed-line">
                      Now looking for
                      <CardThumbs total={a.wantsTotal} ids={a.wants} cardById={cardById} onOpenModal={onOpenModal} />
                    </div>
                  )}
                  {a.spares.length > 0 && (
                    <div className="fr-feed-line">
                      Up for trade
                      <CardThumbs total={a.sparesTotal} ids={a.spares} cardById={cardById} onOpenModal={onOpenModal} />
                    </div>
                  )}
                  {[...a.newDecks.map((d) => ['Shared', d]), ...a.updatedDecks.map((d) => ['Updated', d])].map(([verb, d]) => (
                    <div key={d.id} className="fr-feed-line">
                      {verb} deck <button className="fr-link" onClick={() => onOpenDeck(a.friend.id, d.id)}>{d.name || 'Untitled deck'}</button>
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
  );
}
