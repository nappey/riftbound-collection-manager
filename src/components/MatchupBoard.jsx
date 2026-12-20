import { useState } from 'react';
import { games, matchupBoard, MIN_GAMES, tone, winRate } from '../utils/matchups';
import './matchups.css';

const pct = (c) => `${Math.round(winRate(c) * 100)}%`;
const shortName = (card) => card?.name?.split(/ - |, /)[0] ?? 'Unknown';

// Records for each build against each opponent legend. Picking a square shows
// the matches behind it and the siding plan for that opponent.
export default function MatchupBoard({ matches, builds, cardById, buildName, sidingFor, renderOppNote, onTrack, onTournament, onPractice, practiceCount, onPlanSiding }) {
  const [sel, setSel] = useState(null); // { row, opp }
  const { opps, rows, all } = matchupBoard(matches, builds);
  const shown = rows.length > 1 ? [...rows, all] : rows;
  const row = sel && shown.find(r => r.id === sel.row);
  const cell = row?.byOpp.get(sel.opp);
  const opp = sel && cardById.get(sel.opp);
  const plan = cell ? sidingFor(sel.opp) : null;
  const planText = (m) => Object.entries(m || {}).map(([id, q]) => `${q} ${cardById.get(id)?.name ?? '?'}`).join(', ') || 'nothing';

  const record = (c, label, props = {}) => (
    <button className={`mb-cell ${tone(c)}${props.on ? ' on' : ''}`} onClick={props.onClick} aria-pressed={props.onClick ? !!props.on : undefined} disabled={!props.onClick}
      title={`${label}: ${c.w} won, ${c.l} lost${games(c) < MIN_GAMES ? ` — fewer than ${MIN_GAMES} games` : ''}`}>
      <b>{c.w}–{c.l}</b><small>{games(c) < MIN_GAMES ? `${games(c)} game${games(c) === 1 ? '' : 's'}` : pct(c)}</small>
    </button>
  );

  return (
    <section className="mb" aria-label="Matchups">
      <div className="mb-actions">
        <button className="btn primary" onClick={onTournament}>Tournament mode</button>
        <button className="btn" onClick={onTrack}>Track a game</button>
        <button className="btn" onClick={onPractice} disabled={!practiceCount} title={practiceCount ? `${practiceCount} siding plan${practiceCount === 1 ? '' : 's'} to practice` : 'Add a siding plan first'}>Practice siding</button>
      </div>

      {!rows.length ? (
        <div className="cs-empty">
          <h3>See which matchups are going well</h3>
          <p>Log matches with Tournament mode or Track a game. This board then shows each build’s record against every legend you’ve faced.</p>
        </div>
      ) : (<>
        <p className="mb-key">
          <span><i className="good" /> Winning</span><span><i className="even" /> Even</span><span><i className="bad" /> Losing</span>
          <span><i className="few" /> Fewer than {MIN_GAMES} games</span>
        </p>
        <div className="mb-scroll" tabIndex={0} role="region" aria-label="Records by opponent, scrolls sideways">
          <table className="mb-table">
            <thead>
              <tr>
                <th scope="col">Build</th>
                <th scope="col">Overall</th>
                {opps.map(id => {
                  const c = cardById.get(id);
                  return (
                    <th key={id} scope="col" title={c?.name}>
                      {c?.media?.image_url && <img src={c.media.image_url} alt="" loading="lazy" />}
                      <span>{shortName(c)}</span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {shown.map(r => (
                <tr key={r.id ?? 'none'} className={r.id === 'all' ? 'all' : ''}>
                  <th scope="row">{r.name || 'Untitled build'}</th>
                  <td>{record(r.total, `${r.name}, overall`)}</td>
                  {opps.map(id => {
                    const c = r.byOpp.get(id);
                    const on = sel?.row === r.id && sel.opp === id;
                    return (
                      <td key={id}>{c
                        ? record(c, `${r.name} vs ${cardById.get(id)?.name ?? '?'}`, { on, onClick: () => setSel(on ? null : { row: r.id, opp: id }) })
                        : <span className="mb-none" aria-label="No games">–</span>}</td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!cell && <p className="mb-hint">Select a square to see its matches and your siding plan.</p>}
        {cell && (
          <div className="mb-detail">
            <header>
              <h3>{row.name} vs {opp?.name ?? 'Unknown legend'}</h3>
              <button className="btn ghost btn-sq" onClick={() => setSel(null)} aria-label="Close">✕</button>
            </header>
            <ul className="mb-matches">
              {[...cell.matches].reverse().map(m => (
                <li key={m.id}>
                  <span className={`db-match-badge ${m.result === 'W' ? 'win' : 'loss'}`}>{m.result === 'W' ? 'Win' : 'Loss'}</span>
                  <span>{new Date(m.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                  <span>{[
                    m.games && `games ${m.games.split('').filter(g => g === 'W').length}–${m.games.split('').filter(g => g !== 'W').length}`,
                    m.score && `${m.score[0]}–${m.score[1]}`,
                    m.dice && `roll ${m.dice === 'W' ? 'won' : 'lost'}`,
                    row.id === 'all' && m.buildId && buildName(m.buildId),
                  ].filter(Boolean).join(' · ')}</span>
                  {m.note && <em>{m.note}</em>}
                </li>
              ))}
            </ul>
            <div className="mb-plan">
              <h4>Siding plan</h4>
              {plan
                ? <p><b>Out:</b> {planText(plan.out)}<br /><b>In:</b> {planText(plan.in)}</p>
                : <p>No plan for this legend yet. <button className="btn" onClick={() => onPlanSiding(sel.opp)}>Add one</button></p>}
            </div>
            {renderOppNote(sel.opp, true)}
          </div>
        )}
      </>)}
    </section>
  );
}
