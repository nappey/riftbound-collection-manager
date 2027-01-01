import { canStart, eventDays } from '../utils/teamEvents';

// Tournaments → Team events: what teammates are signed up for this week, then
// the other Nexus Nights nearby.
// `played`: a Map of team event id → how yours went, for the ones you've started here.
export default function TeamEvents({ team, now, busy, played, onStart }) {
  if (!team) return null;
  const ours = team.events.filter((e) => e.players.length);
  const nexus = team.events.filter((e) => e.nexus && !e.players.length);
  const list = (events) => <EventDays events={events} {...{ now, busy, played, onStart }} />;
  return (
    <section className="to-team">
      <h2>Team events this week</h2>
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

function EventDays({ events, now, busy, played, onStart }) {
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
                <li key={e.id} className={e.you ? 'you' : undefined}>
                  <time dateTime={new Date(e.startsAt).toISOString()}>{time(e.startsAt)}</time>
                  <div className="to-team-what">
                    <b>{e.url ? <a href={e.url} target="_blank" rel="noreferrer">{e.name}</a> : e.name}</b>
                    <small>{[e.venue, e.registered != null && `${e.registered}${e.capacity ? ` of ${e.capacity}` : ''} signed up`].filter(Boolean).join(' · ')}</small>
                    {e.players.length > 0 && <ul className="to-who" aria-label="Teammates signed up">
                      {e.players.map((p, i) => <li key={i} className={p.you ? 'you' : undefined}>{p.you ? 'You' : p.name}</li>)}
                    </ul>}
                  </div>
                  {mine ? <span className="to-mine">{mine}</span>
                    : !busy && canStart(e, now) && <button className="btn" onClick={() => onStart(e)}>Play this event</button>}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </>
  );
}
