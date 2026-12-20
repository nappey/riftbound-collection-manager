import { useMemo, useState } from 'react';
import { useGame } from '../games/GameContext';
import {
  isPlaysetEligible, cardTarget, ownedTotal, unitPrice, fmt$,
} from '../utils/analysis';
import MarketSummary from '../components/MarketSummary';
import { useStoredState } from '../hooks/useStoredState';
import { storageKeys } from '../games/storage';

const GOAL_KINDS = { one: 'One of each', playset: 'Full playsets' };
const DAY = 86400000;

const slug = (s) => s.toLowerCase().replace(/\s+/g, '-');
const title = (s) => s.replace(/(^|[\s-])\w/g, (m) => m.toUpperCase()).replace(/-/g, ' ');

function BarRow({ label, owned, total, color, valueText }) {
  const pct = total ? Math.round((owned / total) * 100) : 0;
  return (
    <div className="bar-row">
      <span className="bar-label" style={color ? { color } : undefined}>{label}</span>
      <div className="bar-track">
        <span className="bar-fill" style={{ width: pct + '%', background: color ?? 'var(--accent)' }} />
      </div>
      <span className="bar-value">{valueText ?? `${owned}/${total}`}</span>
      <span className="bar-pct">{pct}%</span>
    </div>
  );
}

export default function Stats({ allCards, collection, foilCollection, prices, pricesLoading, onOpenModal }) {
  const game = useGame();
  const { setOrder: SET_ORDER, setLabels: SET_LABELS } = game;
  const DOMAINS = [...game.faction.values, ...(game.faction.neutral ? [game.faction.neutral] : [])].map(d => d.toLowerCase());
  const RARITIES = game.statsRarities;
  const neutral = (game.faction.neutral ?? '').toLowerCase();
  // Set goals: { [setId]: { kind: 'one' | 'playset', by?: 'YYYY-MM-DD' } }
  const [goals, setGoals] = useStoredState(storageKeys(game.id).goals, {});
  const [draft, setDraft] = useState({ sid: '', kind: 'one', by: '' });
  const [openGoal, setOpenGoal] = useState(null);
  const [today] = useState(() => new Date().setHours(0, 0, 0, 0));

  const goalRows = useMemo(() => Object.entries(goals).map(([sid, g]) => {
    const cards = allCards.filter(c => (c.set?.set_id ?? 'UNK') === sid && isPlaysetEligible(c));
    let have = 0, want = 0, cost = 0, unpriced = 0;
    const missing = [];
    for (const card of cards) {
      const target = g.kind === 'playset' ? cardTarget(card) : 1;
      const owned = Math.min(target, ownedTotal(card, collection, foilCollection));
      have += owned; want += target;
      const need = target - owned;
      if (!need) continue;
      const price = unitPrice(card, prices);
      if (price == null) unpriced += need; else cost += price * need;
      missing.push({ card, need, price });
    }
    missing.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.card.name.localeCompare(b.card.name));
    const daysLeft = g.by ? Math.ceil((new Date(`${g.by}T00:00:00`).getTime() - today) / DAY) : null;
    return { sid, label: SET_LABELS[sid] ?? sid, goal: g, have, want, cost, unpriced, missing, daysLeft };
  }), [goals, allCards, collection, foilCollection, prices, SET_LABELS, today]);
  const setChoices = useMemo(() => {
    const ids = new Set(allCards.filter(isPlaysetEligible).map(c => c.set?.set_id ?? 'UNK'));
    return [...SET_ORDER.filter(s => ids.has(s)), ...[...ids].filter(s => !SET_ORDER.includes(s))];
  }, [allCards, SET_ORDER]);
  function addGoal() {
    if (!draft.sid) return;
    setGoals(g => ({ ...g, [draft.sid]: { kind: draft.kind, ...(draft.by ? { by: draft.by } : {}) } }));
    setDraft({ sid: '', kind: 'one', by: '' });
  }
  const removeGoal = (sid) => setGoals(g => { const n = { ...g }; delete n[sid]; return n; });
  const stats = useMemo(() => {
    const eligible = allCards.filter(isPlaysetEligible);
    const runes = allCards.filter(c => c.classification?.type === 'Rune');
    const tracked = [...eligible, ...runes];

    let uniqueOwned = 0, playsetsDone = 0, normalCopies = 0, foilCopies = 0;

    const byDomain = Object.fromEntries(DOMAINS.map(d => [d, { owned: 0, total: 0 }]));
    const byRarity = Object.fromEntries(RARITIES.map(r => [r, { owned: 0, total: 0 }]));

    for (const card of tracked) {
      const n = collection[card.id] ?? 0;
      const f = foilCollection[card.id] ?? 0;
      normalCopies += n; foilCopies += f;
      const owned = ownedTotal(card, collection, foilCollection);
      const isOwned = owned > 0;
      if (isOwned) uniqueOwned++;
      if (owned >= cardTarget(card)) playsetsDone++;

      const dom = (card.classification?.domain?.[0] ?? neutral).toLowerCase();
      if (byDomain[dom]) { byDomain[dom].total++; if (isOwned) byDomain[dom].owned++; }
      const rar = (card.classification?.rarity ?? '').toLowerCase();
      if (byRarity[rar]) { byRarity[rar].total++; if (isOwned) byRarity[rar].owned++; }
    }

    return {
      total: tracked.length, uniqueOwned, playsetsDone,
      normalCopies, foilCopies,
      byDomain, byRarity,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allCards, collection, foilCollection, game]);

  return (
    <div className="stats-wrap">
      <h1 className="stats-title">Market summary</h1>
      <MarketSummary
        allCards={allCards}
        collection={collection}
        foilCollection={foilCollection}
        prices={prices}
        pricesLoading={pricesLoading}
        onOpenCard={onOpenModal}
      />

      <h2 className="stats-section">Collection progress</h2>
      <div className="stats-cards">
        <div className="stats-card">
          <span className="stats-card-label">Unique owned</span>
          <span className="stats-card-value">{stats.uniqueOwned}<span className="stats-card-sub">/{stats.total}</span></span>
        </div>
        <div className="stats-card">
          <span className="stats-card-label">Playsets complete</span>
          <span className="stats-card-value">{stats.playsetsDone}</span>
        </div>
        <div className="stats-card">
          <span className="stats-card-label">Total copies</span>
          <span className="stats-card-value">{stats.normalCopies + stats.foilCopies}</span>
        </div>
        <div className="stats-card">
          <span className="stats-card-label">Foils owned</span>
          <span className="stats-card-value foil">{stats.foilCopies}</span>
        </div>
      </div>

      <div className="stats-grid">
        {/* Completion by domain */}
        <div className="stats-panel">
          <h2>Completion by {game.faction.label.toLowerCase()}</h2>
          {DOMAINS.filter(d => stats.byDomain[d].total > 0).map(d => (
            <BarRow
              key={d}
              label={d.charAt(0).toUpperCase() + d.slice(1)}
              owned={stats.byDomain[d].owned}
              total={stats.byDomain[d].total}
              color={`var(--d-${d})`}
            />
          ))}
        </div>

        {/* Completion by rarity */}
        <div className="stats-panel">
          <h2>Completion by rarity</h2>
          {RARITIES.filter(r => stats.byRarity[r].total > 0).map(r => (
            <BarRow
              key={r}
              label={title(r)}
              owned={stats.byRarity[r].owned}
              total={stats.byRarity[r].total}
              color={`var(--r-${slug(r)})`}
            />
          ))}
        </div>

      </div>

      {/* Set goals */}
      <div className="stats-panel goals-panel">
        <h2>Set goals</h2>
        {goalRows.length === 0 && (
          <p className="stats-muted">Pick a set to complete — one of each card or full playsets — and see what's left and the cheapest way to finish.</p>
        )}
        {goalRows.map(r => {
          const pct = r.want ? Math.round((r.have / r.want) * 100) : 0;
          const open = openGoal === r.sid;
          const left = r.want - r.have;
          return (
            <div key={r.sid} className={`goal-row${left === 0 ? ' done' : ''}`}>
              <div className="goal-head">
                <span className="goal-name"><b>{r.label}</b> · {GOAL_KINDS[r.goal.kind]}</span>
                {r.daysLeft != null && left > 0 && (
                  <span className={`goal-due${r.daysLeft < 0 ? ' late' : r.daysLeft <= 7 ? ' soon' : ''}`}>
                    {r.daysLeft < 0 ? `${-r.daysLeft} days late` : r.daysLeft === 0 ? 'Due today' : `${r.daysLeft} days left`}
                  </span>
                )}
                <button className="goal-x" onClick={() => removeGoal(r.sid)} aria-label={`Remove the ${r.label} goal`} title="Remove goal">×</button>
              </div>
              <div className="bar-row">
                <div className="bar-track"><span className="bar-fill" style={{ width: pct + '%' }} /></div>
                <span className="bar-value">{r.have}/{r.want}</span>
                <span className="bar-pct">{pct}%</span>
              </div>
              {left === 0 ? (
                <p className="goal-sub ok">🎉 Complete!</p>
              ) : (
                <p className="goal-sub">
                  {left} card{left === 1 ? '' : 's'} to go · {pricesLoading ? '…' : <>about <b>{fmt$(r.cost)}</b>{r.unpriced ? ` + ${r.unpriced} unpriced` : ''}</>}
                  {r.daysLeft > 0 && !pricesLoading && r.cost > 0 && <> · {fmt$(r.cost / Math.max(1, Math.ceil(r.daysLeft / 7)))} a week</>}
                  <button className="goal-toggle" aria-expanded={open} onClick={() => setOpenGoal(open ? null : r.sid)}>
                    {open ? 'Hide' : 'Cheapest cards to finish'}
                  </button>
                </p>
              )}
              {open && left > 0 && (
                <ul className="goal-missing">
                  {r.missing.slice(0, 30).map(({ card, need, price }) => (
                    <li key={card.id}>
                      <button onClick={() => onOpenModal?.(card)}>
                        <span className="goal-need">{need}×</span>
                        <span className="goal-card">{card.name}</span>
                        <span className="goal-price">{price != null ? fmt$(price) : '—'}</span>
                      </button>
                    </li>
                  ))}
                  {r.missing.length > 30 && <li className="stats-muted">+ {r.missing.length - 30} more</li>}
                </ul>
              )}
            </div>
          );
        })}
        <div className="goal-add">
          <select value={draft.sid} onChange={(e) => setDraft(d => ({ ...d, sid: e.target.value }))} aria-label="Set">
            <option value="">Add a goal for…</option>
            {setChoices.map(sid => <option key={sid} value={sid}>{SET_LABELS[sid] ?? sid}{goals[sid] ? ' (has a goal)' : ''}</option>)}
          </select>
          <div className="seg" role="radiogroup" aria-label="Goal">
            {Object.entries(GOAL_KINDS).map(([k, label]) => (
              <button key={k} role="radio" aria-checked={draft.kind === k} className={draft.kind === k ? 'active' : ''} onClick={() => setDraft(d => ({ ...d, kind: k }))}>{label}</button>
            ))}
          </div>
          <label className="goal-by">By <input type="date" value={draft.by} onChange={(e) => setDraft(d => ({ ...d, by: e.target.value }))} aria-label="Target date (optional)" /></label>
          <button className="btn primary" disabled={!draft.sid} onClick={addGoal}>{goals[draft.sid] ? 'Update goal' : 'Add goal'}</button>
        </div>
      </div>
    </div>
  );
}
