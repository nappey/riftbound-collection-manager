import { useEffect, useRef, useState } from 'react';
import CardImg from './CardImg';
import OverflowMenu from './OverflowMenu';
import { useModalFocus } from '../hooks/useModalFocus';
import { useWakeLock } from '../hooks/useWakeLock';
import { ROUND_MINUTES_KEY, TOURNAMENT_KEY } from '../games/storage';
import { searcher } from '../utils/search';
import { liveStatus } from '../utils/liveMatch';
import { gamesText, recordText, tally } from '../utils/matchups';
import * as P from '../utils/playMatch';
import './playScreen.css';

// Event handlers read the time through this (keeps the purity lint quiet).
const clock = () => Date.now();
const fmtClock = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const fmtLeft = (ms) => (ms > 0 ? fmtClock(Math.ceil(ms / 1000) * 1000) : `+${fmtClock(-ms)}`);
const MINUTES = [0, 30, 40, 45, 50, 55, 60, 70, 75, 90];
const WARN_MS = 5 * 60 * 1000;
const eventMinutes = () => {
  try { const v = localStorage.getItem(ROUND_MINUTES_KEY); return v != null && MINUTES.includes(Number(v)) ? Number(v) : P.ROUND_MINUTES; } catch { return P.ROUND_MINUTES; }
};
const DONE = { W: 'You won', L: 'You lost', D: 'Draw' };
const splitName = (card) => card?.name?.replace(/ \([^)]*\)$/, '').split(/ - (.*)/) ?? ['Unknown legend'];
const stored = () => { try { return localStorage.getItem(TOURNAMENT_KEY); } catch { return null; } };

/**
 * One full-screen page for playing: pick the opponent, keep score, side between
 * games, and save the result as one match. Every tap is saved on this device,
 * so closing the page or reloading never loses a game.
 */
export default function PlayScreen({
  deckId, deckName, me, legendCards, cardById, matches, scoreToWin, myBattlefields, battlefields, builds = [], defaultBuildId = null,
  sidingFor, renderOppNote, gameId, live = null, event, rounds, onStartEvent, onEndEvent, onSave, onClose, onOpenCard,
}) {
  const ref = useRef(null);
  useModalFocus(ref);
  const awake = useWakeLock(true);
  const [m, setM] = useState(() => P.readMatch(stored(), deckId) ?? P.freshMatch(event ? 3 : 1, event ? eventMinutes() : 0));
  const [now, setNow] = useState(clock);
  const [saved, setSaved] = useState(null); // the match just saved: { result, opp, bestOf }
  const [q, setQ] = useState('');
  const [eventName, setEventName] = useState('');
  useEffect(() => {
    try { localStorage.setItem(TOURNAMENT_KEY, P.writeMatch(stored(), deckId, m)); } catch { /* storage blocked */ }
  }, [deckId, m]);
  // During an event, the team sees your opponent and score (signed-in website only).
  const show = live?.show;
  useEffect(() => {
    if (show && event) show(liveStatus({ gameId, event, rounds, legendId: me?.id, m }));
  }); // after every render; show() skips anything that hasn't changed
  const shown = event && live?.on && { live: 'team can see this', offline: 'team view is waiting for a connection' }[live.state];
  const [clockOpen, setClockOpen] = useState(false); // its buttons are showing
  const running = !!m.game.since, ticking = running || !!m.clock?.since;
  useEffect(() => {
    if (!ticking) return undefined;
    const t = setInterval(() => setNow(clock()), 1000);
    return () => clearInterval(t);
  }, [ticking]);

  const phase = P.phase(m);
  const left = P.clockLeft(m, now), timeUp = P.timeUp(m, now);
  // A buzz when time is called, on phones that can.
  const timed = timeUp && !!m.clock?.since && phase !== 'done';
  useEffect(() => { if (timed) navigator.vibrate?.([300, 150, 300]); }, [timed]);
  // Each step starts at the top of the page.
  useEffect(() => { if (ref.current) ref.current.scrollTop = 0; }, [phase]);

  const act = (fn) => { const t = clock(); setNow(t); setM(x => fn(x, t)); };
  const g = m.game;
  const { w, l, d } = P.series(m), result = P.outcome(m);
  const games = recordText({ w, l, d });
  const opp = m.opp ? cardById.get(m.opp) : null;
  const gameNo = m.games.length + 1;
  const reached = g.me >= scoreToWin ? 'W' : g.them >= scoreToWin ? 'L' : null;
  const buildId = m.buildId !== undefined && (m.buildId === null || builds.some(b => b.id === m.buildId)) ? m.buildId : defaultBuildId;
  const roundNo = event ? `Round ${rounds.length + 1}` : null;
  const bump = (who, by) => act((x, t) => P.score(x, who, by, scoreToWin, t));
  const stop = (r) => act((x, t) => P.endMatch(x, r, t));
  const setMinutes = (min) => {
    setM(x => P.setClock(x, min));
    if (event) try { localStorage.setItem(ROUND_MINUTES_KEY, String(min)); } catch { /* storage blocked */ }
  };
  const begin = () => act(P.startGame);
  const finish = (r) => act((x, t) => P.endGame(x, r, t));

  function save(result) {
    onSave({ ...P.toRecord(m, result), ...(builds.length ? { buildId } : {}) });
    setSaved({ result, opp: m.opp, bestOf: m.bestOf });
    setM(P.freshMatch(m.bestOf, event ? eventMinutes() : m.clock?.min));
    setClockOpen(false);
    setQ('');
  }
  function drop() {
    if (P.inProgress(m) && !window.confirm('Drop this match without saving it?')) return;
    setM(P.freshMatch(m.bestOf, m.clock?.min));
    setClockOpen(false);
  }
  const pick = (id, bestOf = m.bestOf) => { setSaved(null); setM(x => ({ ...x, opp: id, bestOf })); };

  // Y / O score for you / the opponent (Shift takes a point back), T next turn,
  // Space the clock, Esc closes (the match is kept).
  function onKeyDown(e) {
    if (e.key === 'Escape') { if (!e.defaultPrevented) onClose(); return; }
    if (phase !== 'play' || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    const by = e.shiftKey ? -1 : 1;
    if (k === 'y') bump('me', by);
    else if (k === 'o') bump('them', by);
    else if (k === 't') act((x, t) => P.turn(x, by, t));
    else if (k === ' ' && e.target.tagName !== 'BUTTON') act(P.toggleClock);
    else return;
    e.preventDefault();
  }

  const art = (card, w) => card?.media?.image_url && <CardImg src={card.media.image_url} w={w} draggable={false} />;

  const side = (who, card, label) => {
    const [name, title] = splitName(card);
    const n = g[who];
    return (
      <section className={`ps-side ${who}${n >= scoreToWin ? ' won' : ''}`} aria-label={label}>
        {art(card, 800)}
        <div className="ps-who"><small>{label}</small><b>{name}</b>{title && <span>{title}</span>}</div>
        <output className="ps-points" aria-live="polite" aria-label={`${label}: ${n} of ${scoreToWin} points`}>{n}</output>
        <div className="ps-pips" aria-hidden="true">{Array.from({ length: scoreToWin }, (_, i) => <i key={i} className={i < n ? 'on' : ''} />)}</div>
        <div className="ps-tap">
          <button className="less" onClick={() => bump(who, -1)} disabled={!n} aria-label={`${label}: take a point back`}>−1</button>
          <button className="more" onClick={() => bump(who, 1)} disabled={n >= scoreToWin} aria-label={`${label}: add a point`}>+1</button>
        </div>
      </section>
    );
  };

  const verdict = (r) => <b className={r === 'W' ? 'ok' : r === 'D' ? '' : 'bad'}>{r === 'W' ? 'Won' : r === 'D' ? 'Drew' : 'Lost'}</b>;

  const plan = opp ? sidingFor(m.opp) : null;
  const planRows = (list) => Object.entries(list || {}).map(([id, n]) => ({ card: cardById.get(id), n })).filter(r => r.card && r.n > 0);
  const siding = (now_) => (
    <section className={`ps-plan${now_ ? ' now' : ''}`}>
      <h3>{now_ ? `Side for game ${gameNo}` : 'Siding plan'}</h3>
      {plan ? (
        <div className="ps-cols">
          {[['Out', plan.out, '−'], ['In', plan.in, '+']].map(([label, list, sign]) => (
            <div key={label} className={label.toLowerCase()}>
              <h4>{label}</h4>
              {planRows(list).length
                ? <ul>{planRows(list).map(r => <li key={r.card.id}><button onClick={() => onOpenCard?.(r.card)}>{art(r.card, 120)}<b>{sign}{r.n}</b><span>{r.card.name}</span></button></li>)}</ul>
                : <p>Nothing</p>}
            </div>
          ))}
        </div>
      ) : <p>No plan for this legend yet. You can add one under Details → Siding.</p>}
    </section>
  );

  const seg = (label, value, options, onPick) => (
    <div className="ps-field">
      <span>{label}</span>
      <div className="seg" role="group" aria-label={label}>
        {options.map(([v, text]) => <button key={v} className={value === v ? 'active' : ''} aria-pressed={value === v} onClick={() => onPick(v)}>{text}</button>)}
      </div>
    </div>
  );

  const menu = [
    (m.games.length > 0 || m.ended) && { label: m.ended && !m.ended.withGame ? 'Undo ending the match' : 'Undo last game', onSelect: () => setM(P.undoGame) },
    !result && P.inProgress(m) && { label: 'End match as a win', onSelect: () => stop('W') },
    !result && P.inProgress(m) && { label: 'End match as a loss', onSelect: () => stop('L') },
    !result && P.inProgress(m) && { label: 'End match as a draw', onSelect: () => stop('D') },
    !result && opp && !m.clock && { label: 'Add a round clock', hint: `${eventMinutes() || P.ROUND_MINUTES} min`, onSelect: () => act((x, t) => P.runClock(P.setClock(x, eventMinutes() || P.ROUND_MINUTES), true, t)) },
    phase === 'play' && { label: 'Restart this game', onSelect: () => { if (window.confirm('Set this game back to 0–0?')) setM(x => P.setGame(x, { ...P.freshGame(), on: true, dice: g.dice, mine: g.mine, theirs: g.theirs })); } },
    opp && { label: 'Change opponent', hint: 'Drops this match', onSelect: drop },
    event && 'divider',
    event && live && (live.on
      ? { label: 'Hide from the team', hint: 'Opponent and score', onSelect: () => live.setOn(false) }
      : { label: 'Show to the team', hint: 'Opponent and score', onSelect: () => live.setOn(true) }),
    event && { label: `End ${event.name}`, onSelect: () => { if (window.confirm(`End ${event.name}?`)) onEndEvent(); } },
  ].filter(Boolean);

  const found = searcher(q);
  const faced = P.byFaced(legendCards, matches).filter(({ card }) => !found || found(card.name, ...(card.tags ?? [])));
  const gameScore = (x) => (x.me || x.them ? ` ${x.me}–${x.them}` : '');

  return (
    <div className={`ps-screen ${phase}`} role="dialog" aria-modal="true" aria-label="Play a match" tabIndex={-1} ref={ref} onKeyDown={onKeyDown}>
      <header className="ps-top">
        <button className="btn" onClick={onClose} title="Your match is kept">‹ Exit</button>
        <div>
          <b>{event ? event.name : deckName}</b>
          <span>{[event && recordText(tally(rounds)), opp && roundNo, shown || (awake && 'screen stays on')].filter(Boolean).join(' · ')}</span>
        </div>
        {menu.length > 0 ? <OverflowMenu label="Match options" items={menu} /> : <i />}
      </header>

      {m.clock && (phase === 'ready' || phase === 'play') && (
        <div className={`ps-round${timeUp ? ' up' : left <= WARN_MS ? ' low' : ''}`}>
          <button className="ps-left" aria-expanded={clockOpen} onClick={() => setClockOpen(o => !o)}>
            <span>{timeUp ? 'Time' : 'Round'}</span><b role="timer">{fmtLeft(left)}</b>{!m.clock.since && <span>paused</span>}
          </button>
          {clockOpen && (
            <div className="ps-adjust" role="group" aria-label="Round clock">
              <button onClick={() => setM(x => P.nudgeClock(x, -60000))} aria-label="One minute less">−1 min</button>
              <button onClick={() => act((x, t) => P.runClock(x, !x.clock.since, t))}>{m.clock.since ? 'Pause' : 'Start'}</button>
              <button onClick={() => setM(x => P.nudgeClock(x, 60000))} aria-label="One minute more">+1 min</button>
              <button onClick={() => { setM(x => P.setClock(x, 0)); setClockOpen(false); }}>Remove</button>
            </div>
          )}
          {timeUp && (phase === 'play'
            ? <p role="status">Finish this turn, then play {P.EXTRA_TURNS} more. After that, a {P.LEAD_TO_WIN}-point lead wins the game. Anything closer is a draw.</p>
            : m.games.length > 0 && <p role="status">No new game starts after time. The match goes to whoever has won more games.</p>)}
        </div>
      )}

      {phase === 'pick' && (
        <div className="ps-pick">
          {saved && (
            <div className="ps-saved" role="status">
              <span>✓ Saved: {{ W: 'won', L: 'lost', D: 'drew' }[saved.result]} vs {cardById.get(saved.opp)?.name}.</span>
              {!event && <button className="btn" onClick={() => pick(saved.opp, saved.bestOf)}>Play again</button>}
            </div>
          )}
          <h2>{roundNo ? `${roundNo}: who` : 'Who'} are you playing?</h2>
          <div className="ps-setup">
            {seg('Match', m.bestOf, [[1, 'One game'], [3, 'Best of 3']], (v) => setM(x => ({ ...x, bestOf: v })))}
            <label className="ps-field"><span>Round clock</span>
              <select value={m.clock?.min ?? 0} onChange={(e) => setMinutes(Number(e.target.value))}>
                {MINUTES.map(n => <option key={n} value={n}>{n ? `${n} min` : 'Off'}</option>)}
              </select>
            </label>
            {builds.length > 0 && (
              <label className="ps-field"><span>Build</span>
                <select value={buildId ?? ''} onChange={(e) => { const v = e.target.value || null; setM(x => ({ ...x, buildId: v })); }}>
                  {builds.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
                  <option value="">No specific build</option>
                </select>
              </label>
            )}
            <label className="ps-field grow"><span>Find a legend</span>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name…" />
            </label>
          </div>
          {event ? rounds.length > 0 && (
            <details className="ps-more">
              <summary>Rounds so far · {rounds.length}</summary>
              <ol>{rounds.map(r => <li key={r.id}>{verdict(r.result)} vs {cardById.get(r.oppLegendId)?.name ?? 'Unknown legend'}{r.games ? ` (${gamesText(r.games)})` : ''}</li>)}</ol>
            </details>
          ) : (
            <details className="ps-more">
            <summary>Playing an event?</summary>
            <form className="ps-event" onSubmit={(e) => { e.preventDefault(); onStartEvent(eventName); setEventName(''); setM(x => P.setClock({ ...x, bestOf: 3 }, eventMinutes())); }}>
              <label>Event name<input value={eventName} onChange={(e) => setEventName(e.target.value)} placeholder="Nexus Night, regional…" maxLength={80} /></label>
              <button className="btn">Start event</button>
            </form>
            {live?.on && <p className="ps-none">Your team can follow your opponent and score while you play. You can hide it in the ⋯ menu.</p>}
            </details>
          )}
          <ul className="ps-legends">
            {faced.map(({ card, n }) => {
              const [name, title] = splitName(card);
              return (
                <li key={card.id}>
                  <button onClick={() => pick(card.id)} aria-label={`${card.name}${n ? `, played ${n} time${n === 1 ? '' : 's'}` : ''}`}>
                    {art(card, 360)}
                    {n > 0 && <i>{n}×</i>}
                    <b>{name}</b><span>{title}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {!faced.length && <p className="ps-none">No legend matches “{q}”.</p>}
        </div>
      )}

      {phase === 'ready' && (
        <div className="ps-ready">
          <div className="ps-versus">
            {art(opp, 800)}
            <div><small>{m.bestOf === 3 ? `Game ${gameNo}${gameNo <= 3 ? ' of 3' : ''}` : 'One game'}</small><h2>vs {opp?.name ?? 'Unknown legend'}</h2></div>
            {m.bestOf === 3 && <strong aria-label={`${w} won, ${l} lost${d ? `, ${d} drawn` : ''}`}>{games}</strong>}
          </div>
          {timeUp && m.games.length > 0
            ? <button className="ps-go" onClick={() => stop(P.leader(m))}>Finish: {DONE[P.leader(m)].toLowerCase()} {games}</button>
            : <button className="ps-go" onClick={begin}>Start {m.bestOf === 3 ? `game ${gameNo}` : 'game'}</button>}
          {!(timeUp && gameNo > 1) && (gameNo > 1 || plan) && siding(gameNo > 1)}
          <div className="ps-setup">
            {seg('Dice roll', g.dice, [['W', 'Won'], ['L', 'Lost']], (v) => setM(x => P.setGame(x, { dice: x.game.dice === v ? null : v })))}
            {battlefields.length > 0 && [['mine', 'Your battlefield', myBattlefields.length ? myBattlefields : battlefields], ['theirs', 'Their battlefield', battlefields]].map(([k, label, list]) => (
              <label key={k} className="ps-field grow"><span>{label}</span>
                <select value={g[k] ?? ''} onChange={(e) => { const v = e.target.value || null; setM(x => P.setGame(x, { [k]: v })); }}>
                  <option value="">Not recorded</option>
                  {list.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div className="ps-notes">{renderOppNote(m.opp)}</div>
        </div>
      )}

      {phase === 'play' && (<>
        <div className="ps-board">
          {side('them', opp, 'Opponent')}
          <div className="ps-mid">
            <button className="ps-clock" onClick={() => act(P.toggleClock)} aria-label={`Game clock ${fmtClock(P.elapsed(g, now))}. ${running ? 'Pause' : 'Start'}`}>
              <b>{fmtClock(P.elapsed(g, now))}</b><span>{running ? 'Pause' : g.ran ? 'Resume' : 'Start clock'}</span>
            </button>
            {m.bestOf === 3 && <div className="ps-series"><b aria-label={`${w} games won, ${l} lost${d ? `, ${d} drawn` : ''}`}>{games}</b><span>Game {gameNo}</span></div>}
            <div className="ps-turn">
              <button onClick={() => act((x, t) => P.turn(x, -1, t))} disabled={g.turn < 2} aria-label="Previous turn">−</button>
              <div><b aria-live="polite">{g.turn}</b><span>Turn</span></div>
              <button onClick={() => act((x, t) => P.turn(x, 1, t))} aria-label="Next turn">+</button>
            </div>
          </div>
          {side('me', me, 'You')}
        </div>
        <div className="ps-end" role="group" aria-label="End the game">
          <button className={`win${reached === 'W' ? ' now' : ''}`} onClick={() => finish('W')}>I won{m.bestOf === 3 ? ` game ${gameNo}` : ''}</button>
          <button className="draw" onClick={() => finish('D')}>Draw</button>
          <button className={`loss${reached === 'L' ? ' now' : ''}`} onClick={() => finish('L')}>I lost{m.bestOf === 3 ? ` game ${gameNo}` : ''}</button>
        </div>
        <p className="ps-keys" aria-hidden="true"><kbd>Y</kbd> you +1 · <kbd>O</kbd> opponent +1 · <kbd>Shift</kbd> takes back · <kbd>T</kbd> next turn · <kbd>Space</kbd> clock</p>
        <div className="ps-notes">{renderOppNote(m.opp)}</div>
      </>)}

      {phase === 'done' && (
        <div className="ps-ready">
          <div className={`ps-versus ${{ W: 'win', L: 'loss', D: 'draw' }[result]}`}>
            {art(result === 'L' ? opp : me, 800)}
            <div><small>vs {opp?.name ?? 'Unknown legend'}</small><h2>{DONE[result]}</h2></div>
            <strong>{m.bestOf === 3 ? games : gameScore(m.games[0]).trim()}</strong>
          </div>
          <button className="ps-go" onClick={() => save(result)}>Save {event ? 'round' : 'match'}</button>
          <button className="btn ps-undo" onClick={() => setM(P.undoGame)}>Not right? Go back to the game</button>
          {m.bestOf === 3 && m.games.length > 0 && (
            <ol className="ps-games">{m.games.map((x, i) => <li key={i}>{verdict(x.r)}{gameScore(x)}{x.turns > 1 ? ` · ${x.turns} turns` : ''}{x.ms >= 60000 ? ` · ${Math.round(x.ms / 60000)} min` : ''}</li>)}</ol>
          )}
          <label className="ps-field"><span>Note for this match</span>
            <textarea rows={2} value={m.note} onChange={(e) => { const v = e.target.value; setM(x => ({ ...x, note: v })); }} placeholder="Saved with the match" maxLength={500} />
          </label>
        </div>
      )}
    </div>
  );
}
