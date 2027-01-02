import { useLayoutEffect, useRef, useState } from 'react';
import { gamesText, recordText } from '../utils/matchups';
import { minutesLeft, pairingOf } from '../utils/eventRounds';
import { reduceMotion } from '../utils/displayPrefs';
import './eventTicker.css';

const who = (p) => (p.you ? 'You' : p.name);
const SAID = { W: 'beat', L: 'lost to', D: 'drew with' };
const place = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** "Round 2 of 3 · 24 min left" */
// eslint-disable-next-line react-refresh/only-export-components
export function roundText(play, now) {
  const left = minutesLeft(play, now);
  return [`${play.label}${play.of && play.label.startsWith('Round') ? ` of ${play.of}` : ''}`, play.done ? 'finished' : left === 0 ? 'time is up' : left && `${left} min left`].filter(Boolean).join(' · ');
}

function Line({ p, play }) {
  const now = pairingOf(play, p);
  return (
    <span className="et-line">
      {now?.table != null && <span className="et-table">Table {now.table}</span>}
      <span>
        <b>{who(p)}</b>{' '}
        {!now ? (p.dropped ? 'dropped' : 'not paired this round')
          : !now.opp ? 'has a bye'
          : now.result ? <><em className={now.result}>{SAID[now.result]}</em> <b>{now.opp}</b>{now.games && ` ${gamesText(now.games)}`}</>
          : <>vs <b>{now.opp}</b>{now.games && ` · ${gamesText(now.games)} so far`}</>}
      </span>
      <small>{recordText(p)}{p.rank && ` · ${place(p.rank)}`}</small>
    </span>
  );
}

/** The round being played and every teammate's table and opponent, for a row that opens something else. */
export function Pairings({ play, now }) {
  return (
    <span className="et-pairs">
      <span><span className="et-live"><i aria-hidden="true" />Live</span> {roundText(play, now)}</span>
      {play.players.map((p) => <Line key={p.name} p={p} play={play} />)}
    </span>
  );
}

/**
 * A strip across the page while teammates are at an event: each one's match right
 * now. It scrolls by itself when there's more than fits (unless motion is
 * reduced), and stops while you point at it. events: live ones, with play.
 */
export default function EventTicker({ events, now, onOpen }) {
  const view = useRef(null), run = useRef(null);
  const [long, setLong] = useState(0); // the strip's width when it doesn't fit
  useLayoutEffect(() => {
    if (!view.current) return undefined;
    const look = () => { const w = run.current?.offsetWidth ?? 0; setLong(w > view.current.clientWidth && !reduceMotion() ? w : 0); };
    const ro = new ResizeObserver(look);
    ro.observe(view.current); ro.observe(run.current);
    return () => ro.disconnect();
  }, [events.length]);
  if (!events.length) return null;
  const items = events.map((e) => (
    <span key={e.id} className="et-event">
      <strong>{e.name}</strong><span className="et-round">{roundText(e.play, now)}</span>
      {e.play.players.map((p) => <Line key={p.name} p={p} play={e.play} />)}
    </span>
  ));
  return (
    <button type="button" className="et" onClick={() => onOpen(events[0].id)} aria-label={`Live now: ${events.map((e) => `${e.name}, ${roundText(e.play, now)}`).join('; ')}. Show the rounds.`}>
      <span className="et-live"><i aria-hidden="true" />Live</span>
      <span ref={view} className="et-view">
        <span className={`et-track${long ? ' moving' : ''}`} style={long ? { animationDuration: `${Math.round(long / 45)}s` } : undefined}>
          <span ref={run} className="et-run">{items}</span>
          {long > 0 && <span className="et-run" aria-hidden="true">{items}</span>}
        </span>
      </span>
    </button>
  );
}

// How everyone is doing at one event, in its place in the list: each teammate's
// record, opening to their rounds.
export function EventPlay({ play, now }) {
  if (!play?.players.length) return null;
  return (
    <div className="ep">
      <p className="ep-head">{play.live ? <><span className="et-live"><i aria-hidden="true" />Live</span>{roundText(play, now)}</> : play.over ? 'Final results' : `Last seen: ${play.label}`}</p>
      {play.players.map((p) => (
        <details key={p.name}>
          <summary><Line p={p} play={play} /></summary>
          <ol>
            {p.rounds.map((r, i) => (
              <li key={i}>
                <span>{r.label}</span><b>{r.opp ?? 'Bye'}{r.table != null && <span>Table {r.table}</span>}</b>
                {r.games && <span>{gamesText(r.games)}</span>}
                <span className={`db-match-badge ${{ W: 'win', L: 'loss', D: 'draw' }[r.result] ?? ''}`}>{{ W: 'Win', L: 'Loss', D: 'Draw' }[r.result] ?? 'Playing'}</span>
              </li>
            ))}
          </ol>
        </details>
      ))}
    </div>
  );
}
