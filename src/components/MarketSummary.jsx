import { useMemo, useState } from 'react';
import { useGame } from '../games/GameContext';
import { usePriceHistory } from '../hooks/usePriceHistory';
import { printingLabel } from '../utils/printings';
import { fmt$ } from '../utils/analysis';
import { change, groupHoldings, holdings, rangeStart, valueHistory } from '../utils/portfolio';
import { Delta, TrendPlot } from './PriceTrend';
import './market.css';

const RANGES = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [Infinity, 'All']];
const title = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const share = (v, total) => {
  const p = total ? (v / total) * 100 : 0;
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
};

function Thumb({ card }) {
  return <span className="mk-thumb">{card.media?.image_url && <img src={card.media.image_url} alt="" loading="lazy" />}</span>;
}

function Movers({ heading, rows, empty, onOpenCard }) {
  return (
    <section className="stats-panel">
      <h2>{heading}</h2>
      {rows.length === 0 ? <p className="stats-muted">{empty}</p> : (
        <ul className="mk-movers">
          {rows.map(({ card, qty, diff, pct }) => (
            <li key={card.id}>
              <button onClick={() => onOpenCard?.(card)}>
                <Thumb card={card} />
                <span className="mk-name"><b>{card.name}</b><small>{printingLabel(card)}{qty > 1 ? ` · ${qty} copies` : ''}</small></span>
                <Delta diff={diff} share={pct} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Breakdown({ heading, rows, total, showChange }) {
  const max = Math.max(...rows.map((r) => r.value), 0.01);
  return (
    <section className="stats-panel">
      <h2>{heading}</h2>
      <ul className="mk-break">
        {rows.map((r) => (
          <li key={r.key}>
            <span className="mk-break-name">{r.label}</span>
            <span className="mk-break-value">{fmt$(r.value)}<small>{share(r.value, total)}</small></span>
            <span className="bar-track"><span className="bar-fill" style={{ width: `${(r.value / max) * 100}%` }} /></span>
            {showChange && <Delta diff={r.diff} share={r.pct} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the collection is worth, how that has moved, and what it's made of. */
export default function MarketSummary({ allCards, collection, foilCollection, prices, pricesLoading, onOpenCard }) {
  const game = useGame();
  const history = usePriceHistory(game);
  const [days, setDays] = useState(30);
  const [showAll, setShowAll] = useState(false);
  const [today] = useState(() => new Date().toISOString().slice(0, 10));

  const own = useMemo(() => holdings(allCards, collection, foilCollection, prices), [allCards, collection, foilCollection, prices]);
  const past = useMemo(() => valueHistory(history, own.items, prices, today), [history, own, prices, today]);
  const start = past ? rangeStart(past.dates, days) : 0;

  const view = useMemo(() => {
    const changed = (line) => (line ? change(line, start) : null);
    const rows = own.items.filter((r) => r.value > 0).map((r) => ({ ...r, ...(changed(past?.lines.get(r.card.id)) ?? { diff: null, pct: null }) }));
    const moved = rows.filter((r) => Math.abs(r.diff ?? 0) >= 0.25).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
    const bySet = groupHoldings(own.items, (c) => c.set?.set_id ?? 'UNK', past, start)
      .filter((r) => r.value > 0)
      .map((r) => ({ ...r, label: game.setLabels[r.key] ?? own.items.find((i) => i.card.set?.set_id === r.key)?.card.set?.label ?? r.key }));
    const byRarity = groupHoldings(own.items, (c) => (c.classification?.rarity ?? 'Other').toLowerCase(), past, start)
      .filter((r) => r.value > 0)
      .map((r) => ({ ...r, label: title(r.key) }));
    return {
      rows, bySet, byRarity,
      gainers: moved.filter((r) => r.diff > 0).slice(0, 6),
      losers: moved.filter((r) => r.diff < 0).slice(0, 6),
      top10: rows.slice(0, 10).reduce((s, r) => s + r.value, 0),
      total: past ? change(past.totals, start) : null,
      points: past ? past.dates.slice(start).map((date, i) => ({ date, price: past.totals[start + i] })) : [],
    };
  }, [own, past, start, game]);

  if (pricesLoading) return <div className="stats-panel stats-muted">Loading prices…</div>;
  if (!own.total) {
    return (
      <div className="stats-panel mk-empty">
        <h2>Nothing to value yet</h2>
        <p className="stats-muted">{own.items.length ? 'None of the cards you own have a market price right now.' : 'Add the cards you own on the Cards page and their market value shows up here.'}</p>
      </div>
    );
  }

  const copies = own.items.reduce((s, r) => s + r.qty, 0);
  const high = Math.max(...view.points.map((p) => p.price));
  const low = Math.min(...view.points.map((p) => p.price));
  const shown = showAll ? view.rows.slice(0, 100) : view.rows.slice(0, 10);

  return (
    <>
      <section className="stats-panel mk-hero" aria-label="Collection value">
        <header>
          <div>
            <span className="mk-label">Collection value</span>
            <strong className="mk-total">{fmt$(own.total)}</strong>
            {view.total && <span className="mk-change"><Delta diff={view.total.diff} share={view.total.pct} /> {days === Infinity ? `since ${new Date(`${past.dates[0]}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : `in ${days} days`}</span>}
          </div>
          {past && (
            <div className="seg" role="group" aria-label="Show changes over">
              {RANGES.map(([d, label]) => <button key={label} className={days === d ? 'active' : ''} aria-pressed={days === d} onClick={() => setDays(d)}>{label}</button>)}
            </div>
          )}
        </header>
        {past ? (
          <>
            <TrendPlot points={view.points} axis label="Collection value" />
            <p className="mk-note">The cards you own today, at each day’s market price. Adding or selling cards doesn’t show up as a gain or loss.</p>
          </>
        ) : <p className="mk-note">Price history isn’t available right now, so only today’s value is shown.</p>}
      </section>

      <dl className="mk-facts">
        {past && <div><dt>High and low</dt><dd>{fmt$(high)}<small>low {fmt$(low)}</small></dd></div>}
        <div><dt>Regular cards</dt><dd>{fmt$(own.normalValue)}<small>{share(own.normalValue, own.total)} of value</small></dd></div>
        <div><dt>Foils</dt><dd>{fmt$(own.foilValue)}<small>{share(own.foilValue, own.total)} of value</small></dd></div>
        <div><dt>Top 10 cards</dt><dd>{fmt$(view.top10)}<small>{share(view.top10, own.total)} of value</small></dd></div>
        <div><dt>Average copy</dt><dd>{fmt$(own.total / Math.max(1, copies - own.unpriced))}<small>{own.unpriced ? `${own.unpriced} without a price` : `${copies} copies`}</small></dd></div>
      </dl>

      {past && (
        <div className="stats-grid">
          <Movers heading="Biggest gains" rows={view.gainers} empty="Nothing you own gained 25¢ or more." onOpenCard={onOpenCard} />
          <Movers heading="Biggest drops" rows={view.losers} empty="Nothing you own dropped 25¢ or more." onOpenCard={onOpenCard} />
        </div>
      )}

      <section className="stats-panel">
        <h2>Most valuable cards</h2>
        <table className="mk-table">
          <thead><tr><th scope="col">Card</th><th scope="col">Copies</th><th scope="col">Share</th>{past && <th scope="col">Change</th>}<th scope="col">Value</th></tr></thead>
          <tbody>
            {shown.map(({ card, qty, value, diff, pct }) => (
              <tr key={card.id}>
                <td>
                  <button onClick={() => onOpenCard?.(card)}>
                    <Thumb card={card} />
                    <span className="mk-name"><b>{card.name}</b><small>{printingLabel(card)}</small></span>
                  </button>
                </td>
                <td>{qty}</td>
                <td>{share(value, own.total)}</td>
                {past && <td><Delta diff={diff} share={pct} /></td>}
                <td><b>{fmt$(value)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
        {view.rows.length > 10 && (
          <button className="btn mk-more" onClick={() => setShowAll((s) => !s)}>{showAll ? 'Show the top 10' : `Show ${view.rows.length > 100 ? 'the top 100' : `all ${view.rows.length}`}`}</button>
        )}
      </section>

      <div className="stats-grid">
        <Breakdown heading="Value by set" rows={view.bySet} total={own.total} showChange={!!past} />
        <Breakdown heading="Value by rarity" rows={view.byRarity} total={own.total} showChange={!!past} />
      </div>
    </>
  );
}
