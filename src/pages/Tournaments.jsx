import { useMemo, useState } from 'react';
import { useGame } from '../games/GameContext';
import { TOURNAMENT_KEY } from '../games/storage';
import { usePlace } from '../hooks/usePlace';
import CardImg from '../components/CardImg';
import OverflowMenu from '../components/OverflowMenu';
import EventTicker from '../components/EventTicker';
import TeamEvents from '../components/TeamEvents';
import { useTeamEvents } from '../social/useTeamEvents';
import { deleteEvent, endEvent, listEvents, moveEvent, renameEvent, resumeEvent, startEvent } from '../utils/events';
import { liveStatus } from '../utils/liveMatch';
import { gamesText, RESULT_CLASS, RESULT_NAME, recordText, tally, winPct } from '../utils/matchups';
import * as P from '../utils/playMatch';
import './tournaments.css';

// Tournaments: start an event with one of your decks, play its rounds, and look
// back at every event you've played. Events live on their deck (utils/events.js);
// the play screen opens from the deck builder, which knows the deck's siding.

const FEW = 8; // decks offered before "Show all"
const legendId = (d) => d.legendIds?.[0] ?? d.legendId ?? null;
const day = (ts) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const stored = () => { try { return localStorage.getItem(TOURNAMENT_KEY); } catch { return null; } };
const newEvent = (details) => ({ id: `ev-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ts: Date.now(), ...details });

/** onPlay(deckId), onOpenDeck(deckId), onNewDeck(): handled by the page around this one. */
export default function Tournaments({ decks, setDecks, allCards, live = null, onPlay, onOpenDeck, onNewDeck, onOpenModal }) {
  const game = useGame();
  const cardById = useMemo(() => new Map(allCards.map(c => [c.id, c])), [allCards]);
  const all = useMemo(() => listEvents(decks), [decks]);
  const running = all.filter(x => x.running), past = all.filter(x => !x.running);
  const total = tally(all.flatMap(x => x.rounds));

  // The deck asked for (from its page), else the one from your last event, else the newest.
  const [asked, setAsked] = usePlace('event-deck', null);
  const sorted = useMemo(() => [...decks].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)), [decks]);
  const chosen = sorted.find(d => d.id === asked) ?? all[0]?.deck ?? sorted[0] ?? null;
  const [name, setName] = useState('');
  // The week's team events and Nexus Nights. Joining one starts it here, ready to score.
  const team = useTeamEvents();
  const [opened] = useState(() => Date.now());
  const now = team?.now ?? opened;
  const onNow = (team?.events ?? []).filter(e => e.play?.live && e.play.players.length);
  const played = new Map(all.filter(x => x.event.teamId).map(x => [x.event.teamId, x]));
  const [showAll, setShowAll] = useState(false);
  const shown = showAll || sorted.length <= FEW ? sorted : [...new Set([chosen, ...sorted])].slice(0, FEW);

  const edit = (id, fn) => setDecks(prev => prev.map(d => (d.id === id ? { ...fn(d), updatedAt: Date.now() } : d)));
  const tellTeam = (event, deck, rounds) => live?.show(liveStatus({ gameId: game.id, event, rounds, legendId: legendId(deck), m: null }));

  function begin(deck, details) {
    const event = newEvent(details);
    edit(deck.id, d => startEvent(d, event));
    tellTeam(event, deck, []);
  }
  function start(e) {
    e.preventDefault();
    begin(chosen, { name: name.trim() || `Event ${new Date().toLocaleDateString()}` });
    setName('');
  }
  // One event at a time: joining another ends the one you're in.
  function join(e, deckId) {
    const deck = decks.find(d => d.id === deckId);
    if (!deck || (running.length && !window.confirm(`End ${running[0].event.name} and join ${e.name}?`))) return;
    for (const x of running) edit(x.deck.id, d => endEvent(d, Date.now()));
    setAsked(deckId);
    begin(deck, { name: e.name, teamId: e.id });
    onPlay(deckId);
  }
  function end({ event, deck }) {
    const open = P.readMatch(stored(), deck.id);
    if (!window.confirm(open && P.inProgress(open) ? `End ${event.name}? The round you're playing hasn't been saved.` : `End ${event.name}?`)) return;
    live?.show(null);
    edit(deck.id, d => endEvent(d, Date.now()));
  }
  function resume({ event, deck, rounds }) {
    edit(deck.id, d => resumeEvent(d, event.id, Date.now()));
    tellTeam(event, deck, rounds);
  }
  function rename({ event, deck }) {
    const next = window.prompt('Event name', event.name)?.trim();
    if (next) edit(deck.id, d => renameEvent(d, event.id, next));
  }
  function remove({ event, deck, running: on }) {
    if (!window.confirm(`Delete ${event.name}? Its matches stay in ${deck.name || 'the deck'}'s history.`)) return;
    if (on) live?.show(null);
    edit(deck.id, d => deleteEvent(d, event.id));
  }
  function link({ event, deck, rounds, running: on }, toId) {
    // A round being played moves along with the event.
    const open = on && P.readMatch(stored(), deck.id);
    if (open && P.inProgress(open)) {
      try {
        localStorage.setItem(TOURNAMENT_KEY, P.writeMatch(P.writeMatch(stored(), deck.id, P.freshMatch()), toId, { ...open, buildId: undefined }));
      } catch { /* storage blocked */ }
    }
    setDecks(prev => moveEvent(prev, event.id, toId, Date.now()));
    if (on) tellTeam(event, decks.find(d => d.id === toId), rounds);
  }

  const artOf = (deck) => {
    const id = legendId(deck);
    return (cardById.get(deck.arts?.[id]) ?? cardById.get(id))?.media?.image_url ?? null;
  };
  const art = (deck, w) => { const url = artOf(deck); return url ? <CardImg src={url} alt="" w={w} /> : null; };
  const legendName = (deck) => cardById.get(legendId(deck))?.name ?? 'No legend yet';

  const roundList = ({ rounds }) => (
    <ol className="to-rounds">
      {rounds.map((m, i) => {
        const opp = cardById.get(m.oppLegendId);
        return (
          <li key={m.id}>
            <span className="to-round-n">R{m.round ?? i + 1}</span>
            <button className="to-opp" onClick={() => opp && onOpenModal?.(opp)} title={opp ? 'View card' : undefined}>
              <span className="to-thumb">{opp?.media?.image_url && <CardImg src={opp.media.image_url} alt="" w={120} />}</span>
              <span>{opp?.name ?? 'Unknown legend'}{m.note && <small>{m.note}</small>}</span>
            </button>
            {m.games && <span className="to-games">{gamesText(m.games)}</span>}
            <span className={`db-match-badge ${RESULT_CLASS[m.result] ?? 'loss'}`}>{RESULT_NAME[m.result] ?? 'Loss'}</span>
          </li>
        );
      })}
    </ol>
  );
  const deckField = (x) => (
    <label className="to-deck">
      <span>Deck</span>
      <select value={x.deck.id} onChange={(e) => link(x, e.target.value)}>
        {sorted.map(d => <option key={d.id} value={d.id}>{d.name || 'Untitled deck'}</option>)}
      </select>
      <button type="button" className="btn" onClick={() => onOpenDeck(x.deck.id)}>Open deck</button>
    </label>
  );

  return (
    <div className="to-page">
      <header className="to-head">
        <h1>Tournaments</h1>
        {total.n > 0 && <p>{all.length} event{all.length === 1 ? '' : 's'} · <b>{recordText(total)}</b>{winPct(total) != null && ` · ${winPct(total)}% won`}</p>}
      </header>

      <EventTicker events={onNow} now={now} onOpen={(id) => document.getElementById(`event-${id}`)?.scrollIntoView({ block: 'center' })} />

      {running.map(x => {
        const open = P.readMatch(stored(), x.deck.id);
        const going = open && P.inProgress(open);
        return (
          <section key={x.event.id} className="to-live" aria-label={x.event.name}>
            <div className="to-art">{art(x.deck, 800)}</div>
            <div className="to-live-body">
              <div className="to-live-top">
                <div>
                  <span className="to-now"><i aria-hidden="true" />{going ? `Playing round ${x.n + 1}` : `Round ${x.n + 1} next`}</span>
                  <h2>{x.event.name}</h2>
                </div>
                <strong className="to-record" aria-label={`Record ${recordText(x)}`}>{recordText(x)}</strong>
              </div>
              {deckField(x)}
              <div className="to-acts">
                <button className="btn primary to-play" onClick={() => onPlay(x.deck.id)}>{going ? 'Back to' : 'Play'} round {x.n + 1}</button>
                <button className="btn" onClick={() => end(x)}>End event</button>
                <OverflowMenu label={`More for ${x.event.name}`} items={[
                  { label: 'Rename', onSelect: () => rename(x) },
                  { label: 'Delete event', onSelect: () => remove(x) },
                ]} />
              </div>
              {x.n > 0 && roundList(x)}
            </div>
          </section>
        );
      })}

      <TeamEvents team={team} now={now} played={played} decks={sorted} deckId={chosen?.id} onJoin={join} onPlay={onPlay} />

      {!running.length && (decks.length === 0 ? (
        <section className="to-box">
          <h2>Start an event</h2>
          <p>You need a deck to play with first.</p>
          <button className="btn primary" onClick={onNewDeck}>Go to My Decks</button>
        </section>
      ) : (
        <form className="to-box" onSubmit={start}>
          <h2>Start an event</h2>
          <label className="to-name">
            <span>Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nexus Night, regional…" />
          </label>
          <fieldset>
            <legend>Deck</legend>
            <div className="to-decks">
              {shown.map(d => (
                <label key={d.id} className="to-pick">
                  <input type="radio" name="event-deck" checked={d.id === chosen.id} onChange={() => setAsked(d.id)} />
                  <span className="to-pick-art">{art(d, 400)}</span>
                  <b>{d.name || 'Untitled deck'}</b>
                  <small>{legendName(d)}</small>
                </label>
              ))}
            </div>
            {shown.length < sorted.length && <button type="button" className="btn-link" onClick={() => setShowAll(true)}>Show all {sorted.length} decks</button>}
          </fieldset>
          <button className="btn primary to-play">Start event</button>
        </form>
      ))}

      {past.length > 0 && (
        <section className="to-past">
          <h2>Past events</h2>
          {past.map(x => (
            <details key={x.event.id} className="to-event">
              <summary>
                <span className="to-thumb">{art(x.deck, 120)}</span>
                <span className="to-what"><b>{x.event.name}</b><small>{day(x.event.ts)} · {x.deck.name || 'Untitled deck'}</small></span>
                <span className="to-dots" aria-hidden="true">{x.rounds.map(m => <i key={m.id} className={RESULT_CLASS[m.result] ?? 'loss'} />)}</span>
                <strong>{recordText(x)}</strong>
              </summary>
              <div className="to-event-body">
                {x.n > 0 ? roundList(x) : <p>No rounds were saved.</p>}
                <div className="to-acts">
                  {deckField(x)}
                  <OverflowMenu label={`More for ${x.event.name}`} items={[
                    !running.length && { label: 'Resume event', hint: 'Play more rounds', onSelect: () => resume(x) },
                    { label: 'Rename', onSelect: () => rename(x) },
                    { label: 'Delete event', hint: 'Keeps its matches', onSelect: () => remove(x) },
                  ]} />
                </div>
              </div>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
