import { useEffect, useRef, useState } from 'react';
import { seriesState } from '../utils/matchups';
import { useModalFocus } from '../hooks/useModalFocus';
import { useWakeLock } from '../hooks/useWakeLock';
import { TOURNAMENT_KEY } from '../games/storage';
import './tournament.css';

const FRESH = { opp: '', bestOf: 3, games: [], rolls: [], note: '' };
// The round in progress survives a reload or a phone closing the page.
function loadRound(deckId) {
  try {
    const r = JSON.parse(localStorage.getItem(TOURNAMENT_KEY));
    if (r?.deckId === deckId && Array.isArray(r.games) && Array.isArray(r.rolls)) return { ...FRESH, ...r, bestOf: r.bestOf === 1 ? 1 : 3 };
  } catch { /* nothing saved */ }
  return FRESH;
}

/**
 * One screen for playing an event: big buttons for each game, the siding plan
 * for this opponent, and the round saved as one match when it's decided.
 */
export default function TournamentMode({ deckId, deckName, buildName, legendCards, cardById, sidingFor, renderOppNote, event, rounds, onStartEvent, onEndEvent, onSave, onClose }) {
  const ref = useRef(null);
  useModalFocus(ref);
  const awake = useWakeLock(true);
  const [round, setRound] = useState(() => loadRound(deckId));
  const [name, setName] = useState('');
  const [notes, setNotes] = useState(false);
  const [saved, setSaved] = useState(null); // the round just saved: { result, opp }
  const set = (p) => setRound(r => ({ ...r, ...(typeof p === 'function' ? p(r) : p) }));
  useEffect(() => {
    try { localStorage.setItem(TOURNAMENT_KEY, JSON.stringify({ deckId, ...round })); } catch { /* storage blocked */ }
  }, [deckId, round]);

  const { w, l, winner } = seriesState(round.games, round.bestOf);
  const opp = round.opp ? cardById.get(round.opp) : null;
  const plan = opp ? sidingFor(round.opp) : null;
  const game = round.games.length + 1;
  const list = (m) => Object.entries(m || {}).map(([id, q]) => ({ card: cardById.get(id), q })).filter(r => r.card);
  const wins = rounds.filter(m => m.result === 'W').length;

  function save(result) {
    onSave({
      oppLegendId: round.opp, result, dice: round.rolls[0] ?? null,
      games: round.games.join(''), ...(round.note.trim() ? { note: round.note.trim().slice(0, 500) } : {}),
    });
    setSaved({ result, opp: opp?.name });
    setRound(r => ({ ...FRESH, bestOf: r.bestOf }));
    setNotes(false);
  }
  const played = (r) => { setSaved(null); set(s => ({ games: [...s.games, r] })); };
  const roll = round.rolls[round.games.length] ?? null;
  const setRoll = (v) => set(s => { const rolls = [...s.rolls]; for (let i = 0; i < s.games.length; i++) rolls[i] ??= null; rolls[s.games.length] = v; return { rolls }; });

  return (
    <div className="tm-screen" role="dialog" aria-modal="true" aria-label="Tournament mode" tabIndex={-1} ref={ref} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <header className="tm-top">
        <button className="btn" onClick={onClose}>‹ Exit</button>
        <div>
          <b>{event ? event.name : deckName}</b>
          <span>{[event ? `${wins}–${rounds.length - wins}` : null, buildName, awake ? 'screen stays on' : null].filter(Boolean).join(' · ')}</span>
        </div>
        {event && <button className="btn" onClick={() => { if (window.confirm(`End ${event.name}?`)) onEndEvent(); }}>End event</button>}
      </header>

      {saved && <p className="tm-saved" role="status">✓ Saved: {saved.result === 'W' ? 'won' : 'lost'} vs {saved.opp}.</p>}

      {!event && !round.opp && (
        <form className="tm-event" onSubmit={(e) => { e.preventDefault(); onStartEvent(name); setName(''); }}>
          <label>Playing an event?<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Event name" maxLength={80} /></label>
          <button className="btn">Start event</button>
        </form>
      )}

      {!opp ? (
        <section className="tm-pick">
          <h2>{event ? `Round ${rounds.length + 1}` : 'New round'}: who are you playing?</h2>
          <select value="" onChange={(e) => { setSaved(null); set({ opp: e.target.value }); }} aria-label="Opponent legend">
            <option value="">Opponent legend…</option>
            {legendCards.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div className="seg" role="group" aria-label="Match length">
            {[3, 1].map(n => <button key={n} className={round.bestOf === n ? 'active' : ''} aria-pressed={round.bestOf === n} onClick={() => set({ bestOf: n })}>Best of {n}</button>)}
          </div>
          {rounds.length > 0 && (
            <ol className="tm-rounds">
              {rounds.map(m => <li key={m.id}><b>{m.result === 'W' ? 'Won' : 'Lost'}</b> vs {cardById.get(m.oppLegendId)?.name ?? 'Unknown legend'}{m.games ? ` (${seriesState(m.games.split(''), 3).w}–${seriesState(m.games.split(''), 3).l})` : ''}</li>)}
            </ol>
          )}
        </section>
      ) : (<>
        <section className="tm-score">
          <div>
            <h2>{event ? `Round ${rounds.length + 1} · ` : ''}vs {opp.name}</h2>
            <p>{winner ? (winner === 'W' ? 'You won the round' : 'You lost the round') : `Game ${game}${round.bestOf > 1 ? ` of ${round.bestOf}` : ''}`}</p>
          </div>
          <strong aria-label={`${w} won, ${l} lost`}>{w} – {l}</strong>
        </section>

        {winner ? (
          <div className="tm-big"><button className="tm-btn save" onClick={() => save(winner)}>Save round</button></div>
        ) : (<>
          <div className="tm-big">
            <button className="tm-btn win" onClick={() => played('W')}>Won game {game}</button>
            <button className="tm-btn loss" onClick={() => played('L')}>Lost game {game}</button>
          </div>
          <div className="seg tm-roll" role="group" aria-label={`Dice roll, game ${game}`}>
            <span className="seg-label">Dice roll</span>
            <button className={roll === 'W' ? 'active' : ''} aria-pressed={roll === 'W'} onClick={() => setRoll('W')}>Won</button>
            <button className={roll === 'L' ? 'active' : ''} aria-pressed={roll === 'L'} onClick={() => setRoll('L')}>Lost</button>
          </div>
        </>)}

        <section className={`tm-plan${game > 1 && !winner ? ' now' : ''}`}>
          <h3>{game > 1 && !winner ? `Side for game ${game}` : 'Siding plan'}</h3>
          {plan ? (
            <div className="tm-cols">
              {[['Out', plan.out, '−'], ['In', plan.in, '+']].map(([label, m, sign]) => (
                <div key={label}><h4>{label}</h4>{list(m).length ? <ul>{list(m).map(r => <li key={r.card.id}><b>{sign}{r.q}</b> {r.card.name}</li>)}</ul> : <p>Nothing</p>}</div>
              ))}
            </div>
          ) : <p>No plan for this legend. You can add one under Details → Siding.</p>}
        </section>

        <div className="tm-more">
          <button className="btn" aria-expanded={notes} onClick={() => setNotes(n => !n)}>Notes</button>
          <button className="btn" onClick={() => set(s => ({ games: s.games.slice(0, -1) }))} disabled={!round.games.length}>Undo last game</button>
          {!winner && round.games.length > 0 && (
            <select value="" aria-label="End the round early" onChange={(e) => save(e.target.value)}>
              <option value="">End round early…</option><option value="W">Count it as a win</option><option value="L">Count it as a loss</option>
            </select>
          )}
          <button className="btn ghost" onClick={() => { if (!round.games.length || window.confirm('Drop this round without saving it?')) setRound(r => ({ ...FRESH, bestOf: r.bestOf })); }}>Change opponent</button>
        </div>
        {notes && (
          <div className="tm-notes">
            <label>This round<textarea rows={2} value={round.note} onChange={(e) => set({ note: e.target.value })} placeholder="Saved with the match" maxLength={500} /></label>
            {renderOppNote(round.opp, true)}
          </div>
        )}
      </>)}
    </div>
  );
}
