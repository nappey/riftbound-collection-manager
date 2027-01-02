import { useState } from 'react';
import { EventPlay } from './EventTicker';
import { recordText } from '../utils/matchups';
import { usePush } from '../social/push';
import { useFollowed } from '../social/useFollowed';
import BellIcon from './BellIcon';
import { canStart, eventDays } from '../utils/teamEvents';

// Tournaments → Team events: what teammates are signed up for this week and
// events anyone on the team added by link, then
// the other Nexus Nights nearby.
// On the day, "Join event" starts it with one of your decks and opens the scorer.
// `played`: a Map of team event id → your own event for it (see listEvents).
export default function TeamEvents({ team, now, ...joining }) {
  if (!team) return null;
  const ours = team.events.filter((e) => e.players.length || e.play?.players.length || e.added || e.addedBy);
  const nexus = team.events.filter((e) => e.nexus && !ours.includes(e));
  const list = (events) => <EventDays events={events} now={now} onRemove={team.remove} {...joining} />;
  return (
    <section className="to-team">
      <h2>Team events</h2>
      <AddEvent onAdd={team.add} />
      <AlertNote />
      {team.state === 'loading' && <p className="to-note" role="status">Looking for events…</p>}
      {team.state === 'error' && (
        <div className="to-note"><p role="status">Couldn't load the team's events.</p><button className="btn" onClick={team.refresh}>Try again</button></div>
      )}
      {team.state === 'ready' && !ours.length && <p className="to-note">Nobody on the team is signed up for an event in the next week (within about 100 miles of Indianapolis).</p>}
      {list(ours)}
      {nexus.length > 0 && (
        <details className="to-nexus">
          <summary>{ours.some((e) => e.nexus) ? 'Other Nexus Nights nearby' : 'Nexus Nights nearby'}<span>{nexus.length}</span></summary>
          {list(nexus)}
        </details>
      )}
    </section>
  );
}

// Whether alerts for the events you follow reach this device with the site closed.
const ALERTS = {
  on: 'Alerts for events you follow come to this device, even with the site closed.',
  blocked: "Notifications are blocked for this site, so you'll only see alerts while it's open. You can allow them in your browser's site settings.",
  install: 'To get alerts on this iPhone, tap Share, then Add to Home Screen, and follow an event from there.',
};
function AlertNote() {
  const push = usePush(), { followed } = useFollowed();
  return Object.keys(followed).length > 0 && ALERTS[push] ? <p className="to-alerts">{ALERTS[push]}</p> : null;
}

function EventDays({ events, now, played, decks, deckId, onJoin, onPlay, onRemove }) {
  const { followed, toggle } = useFollowed();
  const [joining, setJoining] = useState(null); // the event a deck is being picked for
  const time = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return (
    <>
      {eventDays(events, now).map((d) => (
        <div key={d.key} className="to-day">
          <h3>{d.label}</h3>
          <ul>
            {d.events.map((e) => {
              const mine = played.get(e.id);
              return (
                <li key={e.id} id={`event-${e.id}`} className={e.you ? 'you' : undefined}>
                  <time dateTime={new Date(e.startsAt).toISOString()}>{time(e.startsAt)}</time>
                  <div className="to-team-what">
                    <b>{e.url ? <a href={e.url} target="_blank" rel="noreferrer">{e.name}</a> : e.name}</b>
                    <small>{[e.venue, e.registered != null && `${e.registered}${e.capacity ? ` of ${e.capacity}` : ''} signed up`].filter(Boolean).join(' · ')}</small>
                    {(e.added || e.addedBy) && (
                      <small>
                        Added by {[e.added && 'you', ...(e.addedBy ?? [])].filter(Boolean).join(', ')}
                        {e.added && <> · <button type="button" className="btn-link" aria-label={`Remove ${e.name}`} onClick={() => onRemove(e.id)}>Remove</button></>}
                      </small>
                    )}
                    {!e.play?.players.length && e.players.length > 0 && <ul className="to-who" aria-label="Teammates signed up">
                      {e.players.map((p, i) => <li key={i} className={p.you ? 'you' : undefined}>{p.you ? 'You' : p.name}</li>)}
                    </ul>}
                    <EventPlay play={e.play} now={now} />
                  </div>
                  {!e.play?.over && (
                    <button className={`btn to-follow${followed[e.id] ? ' on' : ''}`} aria-pressed={!!followed[e.id]} aria-label={`Follow ${e.name}`} title="Get told about new rounds and results" onClick={() => toggle(e)}>
                      <BellIcon />{followed[e.id] ? 'Following' : 'Follow'}
                    </button>
                  )}
                  {mine?.running ? <button className="btn" onClick={() => onPlay(mine.deck.id)}>Back to scoring · {recordText(mine)}</button>
                    : mine ? <span className="to-mine">Played · {recordText(mine)}</span>
                    : decks.length > 0 && canStart(e, now) && joining !== e.id && (
                      <button className="btn" onClick={() => (decks.length === 1 ? onJoin(e, deckId) : setJoining(e.id))}>Join event</button>
                    )}
                  {!mine && joining === e.id && <JoinForm event={e} {...{ decks, deckId, onJoin }} onCancel={() => setJoining(null)} />}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </>
  );
}

function JoinForm({ event, decks, deckId, onJoin, onCancel }) {
  const [deck, setDeck] = useState(deckId);
  return (
    <form className="to-join" onSubmit={(e) => { e.preventDefault(); onJoin(event, deck); }}>
      <label>
        <span>Deck</span>
        <select autoFocus value={deck} onChange={(e) => setDeck(e.target.value)}>
          {decks.map((d) => <option key={d.id} value={d.id}>{d.name || 'Untitled deck'}</option>)}
        </select>
      </label>
      <button className="btn primary">Start scoring</button>
      <button type="button" className="btn" onClick={onCancel}>Cancel</button>
    </form>
  );
}

// Any PlayRiftbound event can be added by its link, wherever and whenever it is.
function AddEvent({ onAdd }) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  async function submit(e) {
    e.preventDefault();
    if (busy || !link.trim()) return;
    setBusy(true);
    const wrong = await onAdd(link);
    setBusy(false);
    setProblem(wrong);
    if (!wrong) setLink('');
  }
  return (
    <form className="to-add" onSubmit={submit}>
      <input
        type="text" inputMode="url" autoComplete="off" aria-label="PlayRiftbound event link" aria-describedby={problem ? 'to-add-problem' : undefined}
        placeholder="PlayRiftbound link" value={link} onChange={(e) => { setLink(e.target.value); setProblem(null); }}
      />
      <button className="btn" disabled={busy}>{busy ? 'Adding…' : 'Add for the team'}</button>
      {problem && <p id="to-add-problem" role="alert">{problem}</p>}
    </form>
  );
}
