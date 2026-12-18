import { useEffect, useRef, useState } from 'react';
import './modals.css';
import { useModalFocus } from '../hooks/useModalFocus';

// Event handlers read the time through this (keeps the purity lint quiet).
const clock = () => Date.now();

const fmtClock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * A live game: both scores up to `scoreToWin`, a turn counter and a clock.
 * Logging the result hands the match to `onSave`; the siding plan and notes
 * for the chosen opponent are shown alongside.
 */
export default function MatchTracker({
  title, subtitle, legendCards, cardById, scoreToWin, event, onSave, onClose,
  sidingFor, renderOppNote, onOpenModal, builds = [], defaultBuildId = null,
}) {
  const [opp, setOpp] = useState('');
  const [buildId, setBuildId] = useState(defaultBuildId); // build being played; null = none
  const [dice, setDice] = useState(null);
  const [me, setMe] = useState(0);
  const [them, setThem] = useState(0);
  const [turn, setTurn] = useState(1);
  const [startedAt, setStartedAt] = useState(null);
  const [now, setNow] = useState(clock);
  const [paused, setPaused] = useState(0);        // ms spent paused before the current pause
  const [pauseAt, setPauseAt] = useState(null);   // set while paused
  const [saved, setSaved] = useState(null);
  const dialogRef = useRef(null);

  useModalFocus(dialogRef);
  useEffect(() => {
    if (!startedAt || pauseAt) return undefined;
    const t = setInterval(() => setNow(clock()), 1000);
    return () => clearInterval(t);
  }, [startedAt, pauseAt]);

  const elapsed = startedAt ? (pauseAt ?? now) - startedAt - paused : 0;
  const winner = me >= scoreToWin ? 'W' : them >= scoreToWin ? 'L' : null;
  function startIfIdle() {
    if (!startedAt) { const t = clock(); setStartedAt(t); setNow(t); }
  }
  function bump(set, v) {
    startIfIdle();
    set(x => Math.max(0, Math.min(scoreToWin, x + v)));
  }
  function togglePause() {
    if (!startedAt) { startIfIdle(); return; }
    if (pauseAt) { setPaused(p => p + (clock() - pauseAt)); setNow(clock()); setPauseAt(null); }
    else setPauseAt(clock());
  }
  function reset() {
    setMe(0); setThem(0); setTurn(1); setStartedAt(null); setPaused(0); setPauseAt(null); setDice(null); setSaved(null);
  }
  // Closing mid-game would lose the score — check first.
  const inProgress = !saved && (me > 0 || them > 0 || turn > 1 || startedAt != null);
  function requestClose() {
    if (inProgress && !window.confirm("Close the tracker? This game hasn't been logged.")) return;
    onClose();
  }
  // Y / O score for you / the opponent (Shift takes a point back),
  // T next turn, Space starts or pauses the clock, Esc closes.
  function onKeyDown(e) {
    if (e.key === 'Escape') { e.preventDefault(); requestClose(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    const d = e.shiftKey ? -1 : 1;
    if (k === 'y') bump(setMe, d);
    else if (k === 'o') bump(setThem, d);
    else if (k === 't') { startIfIdle(); setTurn(t => Math.max(1, t + d)); }
    else if (k === ' ' && e.target.tagName !== 'BUTTON') togglePause();
    else return;
    e.preventDefault();
  }
  function log(result) {
    if (!opp) return;
    onSave({
      oppLegendId: opp, result, dice, // null when the roll wasn't recorded
      score: [me, them], turns: turn, durationMs: startedAt ? elapsed : null,
      ...(builds.length ? { buildId } : {}),
    });
    setSaved(result);
  }

  const plan = opp ? sidingFor?.(opp) : null;
  const planRows = (m) => Object.entries(m || {}).filter(([, q]) => q > 0).map(([id, q]) => ({ card: cardById.get(id), q })).filter(r => r.card);
  const oppCard = opp ? cardById.get(opp) : null;

  const scorer = (label, v, set, who) => (
    <div className={`mt-score ${who}${winner === (who === 'me' ? 'W' : 'L') ? ' won' : ''}`}>
      <span className="mt-score-label">{label}</span>
      <span className="mt-score-n" aria-live="polite">{v}<small>/{scoreToWin}</small></span>
      <div className="mt-pips" aria-hidden="true">
        {Array.from({ length: scoreToWin }, (_, i) => <i key={i} className={i < v ? 'on' : ''} />)}
      </div>
      <div className="mt-score-btns">
        <button className="btn" onClick={() => bump(set, -1)} disabled={v === 0} aria-label={`${label} minus one`}>−</button>
        <button className="btn primary" onClick={() => bump(set, 1)} disabled={v >= scoreToWin} aria-label={`${label} plus one`}>＋1</button>
      </div>
    </div>
  );

  return (
    <div className="pt-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}>
      <div className="pt-dialog mt-dialog" role="dialog" aria-modal="true" aria-label="Match tracker" tabIndex={-1} ref={dialogRef} onKeyDown={onKeyDown}>
        <header className="pt-head">
          <div>
            <h2>Match · {title}</h2>
            <p>{buildId && builds.some(b => b.id === buildId) ? <>Playing <b>{builds.find(b => b.id === buildId).name}</b>{subtitle ? ' · ' : ''}</> : null}{subtitle}{event ? <> · <b className="mt-event-chip">{event.name} — round {event.round}</b></> : null}</p>
          </div>
          <button className="pt-x" onClick={requestClose} aria-label="Close match tracker">✕</button>
        </header>

        <div className="mt-setup">
          <select className="db-champ-select" value={opp} onChange={(e) => setOpp(e.target.value)} aria-label="Opponent legend">
            <option value="">Opponent legend…</option>
            {legendCards.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div className="seg" role="radiogroup" aria-label="Dice roll">
            <span className="seg-label">Roll</span>
            <button role="radio" aria-checked={dice === 'W'} className={dice === 'W' ? 'active' : ''} onClick={() => setDice('W')}>Won</button>
            <button role="radio" aria-checked={dice === 'L'} className={dice === 'L' ? 'active' : ''} onClick={() => setDice('L')}>Lost</button>
          </div>
          {builds.length > 0 && (
            <select className="db-champ-select mt-build-select" value={buildId ?? ''} onChange={(e) => setBuildId(e.target.value || null)}
              aria-label="Build played" title="Which build you're playing — the result counts toward its record" disabled={!!saved}>
              {builds.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
              <option value="">No specific build</option>
            </select>
          )}
        </div>

        <div className="mt-board">
          {scorer('You', me, setMe, 'me')}
          <div className="mt-mid">
            <div className="mt-clock" title="Game time">{fmtClock(elapsed)}</div>
            <button className="btn ghost" onClick={togglePause}>{!startedAt ? 'Start clock' : pauseAt ? 'Resume' : 'Pause'}</button>
            <div className="mt-turn">
              <span>Turn</span>
              <button className="btn ghost btn-sq" onClick={() => setTurn(t => Math.max(1, t - 1))} aria-label="Previous turn">−</button>
              <b aria-live="polite">{turn}</b>
              <button className="btn ghost btn-sq" onClick={() => { startIfIdle(); setTurn(t => t + 1); }} aria-label="Next turn">＋</button>
            </div>
          </div>
          {scorer(oppCard?.name ?? 'Opponent', them, setThem, 'them')}
        </div>

        <div className="mt-actions">
          {saved
            ? <span className="mt-saved" role="status">✓ Logged as a {saved === 'W' ? 'win' : 'loss'}{event ? ` in ${event.name}` : ''}.</span>
            : winner
              ? <span className="mt-hint">{winner === 'W' ? 'You reached' : 'They reached'} {scoreToWin} — log it?</span>
              : <span className="mt-hint">{opp ? 'Log the result when the game ends.' : 'Pick the opponent\'s legend to log the result.'}</span>}
          {!saved && (
            <>
              <button className={`btn${winner === 'W' ? ' primary' : ''}`} disabled={!opp} onClick={() => log('W')}>Log win</button>
              <button className={`btn${winner === 'L' ? ' primary' : ''}`} disabled={!opp} onClick={() => log('L')}>Log loss</button>
            </>
          )}
          <button className="btn ghost" onClick={reset}>{saved ? 'Next game' : 'Reset'}</button>
        </div>

        <p className="mt-keys" aria-hidden="true">
          <kbd>Y</kbd> you +1 · <kbd>O</kbd> opponent +1 · <kbd>Shift</kbd> takes back · <kbd>T</kbd> next turn · <kbd>Space</kbd> clock · <kbd>Esc</kbd> close
        </p>

        {opp && (
          <div className="mt-intel">
            <section>
              <h3>Siding vs {oppCard?.name}</h3>
              {plan ? (
                <div className="mt-plan">
                  {[['Out', plan.out, 'out'], ['In', plan.in, 'in']].map(([label, m, cls]) => (
                    <div key={cls} className={`mt-plan-col ${cls}`}>
                      <h4>{label}</h4>
                      {planRows(m).length
                        ? <ul>{planRows(m).map(r => <li key={r.card.id}><button onClick={() => onOpenModal?.(r.card)}>{r.q}× {r.card.name}</button></li>)}</ul>
                        : <p className="pt-note">Nothing</p>}
                    </div>
                  ))}
                </div>
              ) : <p className="pt-note">No siding plan for this legend yet — add one under Details → Siding.</p>}
            </section>
            <section>{renderOppNote?.(opp)}</section>
          </div>
        )}
      </div>
    </div>
  );
}
