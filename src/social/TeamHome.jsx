import { useEffect, useMemo, useState } from 'react';
import Avatar from '../components/Avatar';
import CardImg from '../components/CardImg';
import { useSync } from '../sync/SyncContext';
import { listRecentPosts } from '../sync/cloud';
import { timeAgo } from '../sync/timeAgo';
import { useGame } from '../games/GameContext';
import { listEvents, teamResults } from '../utils/events';
import { recordText } from '../utils/matchups';
import { postSummary, wantedBoard } from '../utils/team';
import { useSocial } from './SocialContext';
import { useTeamEvents } from './useTeamEvents';
import DeckTile from './DeckTile';
import LiveMatches from './LiveMatches';
import EventTicker, { Pairings } from '../components/EventTicker';
import { pairingNow, withFetched } from '../utils/teamEvents';
import EventResults from './EventResults';
import TeamGate from './TeamGate';
import './social.css';
import './teamHome.css';

// Home: the first page after signing in. What Friendly Fire is doing right now,
// each part leading to the page it comes from. Website only.

const EVENTS = 4, TALK = 5, DECKS = 3, WANTED = 8, RESULTS = 4;
const list = new Intl.ListFormat(undefined, { type: 'conjunction' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function Panel({ title, more, onMore, children }) {
  return (
    <section className="hm-panel">
      <header><h2>{title}</h2>{more && <button className="btn-link" onClick={onMore}>{more}</button>}</header>
      {children}
    </section>
  );
}

function EventRow({ event, now, onOpen }) {
  const at = new Date(event.startsAt);
  const who = event.players.map((p) => (p.you ? 'You' : p.name));
  const from = [event.added && 'you', ...(event.addedBy ?? [])].filter(Boolean);
  return (
    <li>
      <button className="hm-row" onClick={onOpen}>
        <time dateTime={at.toISOString()}>
          <b>{at.toLocaleDateString(undefined, { weekday: 'short' })}</b>
          {at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
        </time>
        <span className="hm-row-body">
          <b>{event.name}</b>
          <span>{[at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }), event.venue].filter(Boolean).join(' · ')}</span>
          {event.play?.live && event.play.players.length > 0 ? <Pairings play={event.play} now={now} /> : <span className="hm-who">{who.length ? `Going: ${list.format(who)}` : `Added by ${list.format(from)}`}</span>}
        </span>
      </button>
    </li>
  );
}

/**
 * onGo(page): open another page. The rest open one thing on it: onOpenMember(id),
 * onOpenDeck(ownerId, deckId), onOpenWanted(filter), onPlay(deckId).
 */
export default function TeamHome({ me, mine, people, myDecks, cardById, collection, foilCollection, onGo, onOpenMember, onOpenDeck, onOpenWanted, onPlay, onOpenModal }) {
  const sync = useSync(), social = useSocial(), game = useGame(), team = useTeamEvents();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);
  const { setWatching, enabled } = social;
  useEffect(() => { setWatching('home'); return () => setWatching(null); }, [setWatching]);

  // The newest comments and suggestions: read on opening and on coming back to the tab.
  const [posts, setPosts] = useState(null); // null until the first answer
  useEffect(() => {
    if (!enabled) return undefined;
    let on = true;
    const look = () => listRecentPosts(game.id).then((p) => { if (on) setPosts(p); }, () => { if (on) setPosts((p) => p ?? []); });
    look();
    window.addEventListener('focus', look);
    return () => { on = false; window.removeEventListener('focus', look); };
  }, [enabled, game.id]);

  const shared = useMemo(() => (me ? [me, ...sync.friends] : sync.friends)
    .flatMap((owner) => (owner.games?.[game.id]?.decks ?? []).map((deck) => ({ deck, owner })))
    .sort((a, b) => (b.deck.sharedAt ?? b.deck.updatedAt ?? 0) - (a.deck.sharedAt ?? a.deck.updatedAt ?? 0)),
  [me, sync.friends, game.id]);
  const board = useMemo(() => (mine ? wantedBoard([mine, ...people], cardById, mine.id) : []), [mine, people, cardById]);
  const playing = useMemo(() => listEvents(myDecks).find((x) => x.running), [myDecks]);
  const started = team?.started;
  const results = useMemo(() => {
    const everyone = (me ? [me, ...sync.friends] : sync.friends).map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, results: p.games?.[game.id]?.results ?? [] }));
    return withFetched(teamResults(everyone), started ?? [], everyone);
  }, [me, sync.friends, game.id, started]);

  if (!sync.member) return <TeamGate title="Friendly Fire" />;

  const members = me ? [{ id: me.id, name: me.name, avatar: me.avatar }, ...social.members] : social.members;
  const byId = new Map(members.map((m) => [m.id, m]));
  const liveRows = social.live.filter((l) => byId.has(l.userId)).map((l) => ({ live: l, person: byId.get(l.userId), isMe: l.userId === me?.id, pairing: pairingNow(team?.events ?? [], byId.get(l.userId).name) }));

  const live = (team?.events ?? []).filter((e) => e.play?.live && e.play.players.length);
  const upcoming = (team?.events ?? []).filter((e) => !e.play?.over && (e.players.length || e.added || e.addedBy));
  const deckOf = new Map(shared.map((e) => [`${e.owner.id}/${e.deck.id}`, e]));
  const talk = (posts ?? []).filter((p) => deckOf.has(`${p.ownerId}/${p.deckId}`)).slice(0, TALK);
  const wanted = board.filter((r) => r.wantedBy.some((p) => p.id !== me?.id));
  const waiting = social.waiting.filter((id) => myDecks.some((d) => d.id === id && d.shared));
  const canGet = board.filter((r) => r.forYou && r.spare.length > 0).length;
  const canHelp = board.filter((r) => r.youCanHelp).length;

  return (
    <div className="fr-page hm">
      <header className="hm-head">
        <h1>{social.logo?.image && <img src={social.logo.image} alt="" />}Friendly Fire</h1>
        <div className="hm-faces">
          {members.map((m) => (
            <button key={m.id} onClick={() => onOpenMember(m.id)} title={m.name} aria-label={m.name}><Avatar name={m.name} src={m.avatar} size={36} /></button>
          ))}
        </div>
      </header>

      <EventTicker events={live} now={team?.now} onOpen={() => onGo('tournaments')} />

      {(playing || waiting.length > 0 || canGet > 0 || canHelp > 0) && (
        <div className="tm-calls">
          {playing && <button onClick={() => onPlay(playing.deck.id)}>You're playing <b>{playing.event.name}</b> · {recordText(playing)} ›</button>}
          {waiting.length > 0 && <button onClick={() => (new Set(waiting).size === 1 ? onOpenDeck(me.id, waiting[0]) : onGo('friends-decks'))}><b>{waiting.length}</b> suggestion{waiting.length === 1 ? '' : 's'} waiting on your deck{new Set(waiting).size === 1 ? '' : 's'} ›</button>}
          {canGet > 0 && <button onClick={() => onOpenWanted('mine')}><b>{canGet}</b> card{canGet === 1 ? '' : 's'} you want, a teammate can spare ›</button>}
          {canHelp > 0 && <button onClick={() => onOpenWanted('help')}><b>{canHelp}</b> card{canHelp === 1 ? '' : 's'} teammates want, you can spare ›</button>}
        </div>
      )}

      <LiveMatches rows={liveRows} cardById={cardById} now={now} onOpen={onOpenMember} />

      <div className="hm-cols">
        <Panel title="Next events" more={upcoming.length > EVENTS ? `All ${upcoming.length} events` : 'Tournaments'} onMore={() => onGo('tournaments')}>
          {upcoming.length > 0 ? (
            <ul className="hm-rows">{upcoming.slice(0, EVENTS).map((e) => <EventRow key={e.id} event={e} now={team.now} onOpen={() => onGo('tournaments')} />)}</ul>
          ) : (
            <p>{team?.state === 'loading' ? 'Looking for events…' : team?.state === 'error' ? "Couldn't load the team's events right now." : 'Nobody is signed up for anything this week. Add an event on Tournaments.'}</p>
          )}
        </Panel>

        <Panel title="Deck talk" more="Shared decks" onMore={() => onGo('friends-decks')}>
          {talk.length > 0 ? (
            <ul className="hm-rows">
              {talk.map((p) => {
                const author = byId.get(p.authorId) ?? { name: 'Someone' };
                return (
                  <li key={p.id}>
                    <button className="hm-row" onClick={() => onOpenDeck(p.ownerId, p.deckId)}>
                      <Avatar name={author.name} src={author.avatar} size={36} />
                      <span className="hm-row-body">
                        <span><b>{p.authorId === me?.id ? 'You' : author.name}</b> on <b>{deckOf.get(`${p.ownerId}/${p.deckId}`).deck.name || 'Untitled deck'}</b> · {timeAgo(p.at, now)}</span>
                        <span className="hm-said">{postSummary(p, cardById)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>{posts ? 'No comments yet. Open a shared deck to start one.' : 'Loading…'}</p>
          )}
        </Panel>
      </div>

      {results.length > 0 && (
        <Panel title="Latest results">
          <EventResults rows={results} few={RESULTS} myId={me?.id} cardById={cardById} onOpenMember={onOpenMember} onOpenModal={onOpenModal} />
        </Panel>
      )}

      {shared.length > 0 && (
        <Panel title="Newest decks" more={shared.length > DECKS ? `All ${shared.length} decks` : null} onMore={() => onGo('friends-decks')}>
          <ul className="sd-grid">
            {shared.slice(0, DECKS).map(({ deck, owner }) => (
              <DeckTile
                key={`${owner.id}/${deck.id}`} deck={deck} owner={owner} isMine={owner.id === me?.id} cardById={cardById}
                collection={collection} foilCollection={foilCollection} now={now} onOpen={() => onOpenDeck(owner.id, deck.id)}
              />
            ))}
          </ul>
        </Panel>
      )}

      {wanted.length > 0 && (
        <Panel title="Teammates are looking for" more={wanted.length > WANTED ? `All ${plural(wanted.length, 'card')}` : 'Wanted'} onMore={() => onOpenWanted('all')}>
          <ul className="hm-cards">
            {wanted.slice(0, WANTED).map((r) => (
              <li key={r.card.id}>
                <button onClick={() => onOpenModal(r.card)}>
                  <span className="hm-card-art">{r.card.media?.image_url && <CardImg src={r.card.media.image_url} alt="" w={240} />}</span>
                  <b>{r.card.name}</b>
                  <span>{list.format(r.wantedBy.filter((p) => p.id !== me?.id).map((p) => p.name))}</span>
                  {r.youCanHelp && <span className="ok">You can spare one</span>}
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

    </div>
  );
}
