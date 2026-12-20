import { useState } from 'react';
import { useGame } from '../games/GameContext';
import { usePriceHistory } from '../hooks/usePriceHistory';
import { priceChange, priceMoves, seriesFor } from '../utils/priceHistory';
import { fmt$ } from '../utils/analysis';
import './priceTrend.css';

const day = (d, long) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(long ? { year: 'numeric' } : {}) });
const signed = (n) => `${n < 0 ? '−' : '+'}${fmt$(Math.abs(n))}`;
const pct = (x) => `${x < 0 ? '−' : '+'}${Math.abs(x * 100).toFixed(Math.abs(x) < 0.1 ? 1 : 0)}%`;

/** "▲ +$1.20 (+8%)" — arrow and sign carry the direction, not just the color. */
export function Delta({ diff, share }) {
  const flat = Math.abs(diff) < 0.005;
  return (
    <span className={`pr-delta ${flat ? 'flat' : diff > 0 ? 'up' : 'down'}`}>
      <i aria-hidden="true">{flat ? '–' : diff > 0 ? '▲' : '▼'}</i>
      {flat ? 'No change' : `${signed(diff)}${share != null ? ` (${pct(share)})` : ''}`}
    </span>
  );
}

// Round steps for the value axis: 3–5 lines between the low and the high.
function ticksFor(lo, hi) {
  const raw = (hi - lo) / 3 || Math.max(hi, 1) / 3;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * unit).find(v => v >= raw);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(v);
  return out.length > 1 ? out : [out[0], out[0] + step];
}
const axisMoney = (v, step) => `$${v.toLocaleString('en-US', step < 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`;

/**
 * A line of [{ date, price }] with a crosshair, and the numbers as a table.
 * `axis` makes it a full chart with gridlines, amounts and dates.
 */
export function TrendPlot({ points, axis = false, label = 'Price' }) {
  const [at, setAt] = useState(null); // hovered point
  const W = 100, H = 100, PAD = axis ? 0 : 8;
  const t = points.map(p => Date.parse(p.date));
  const lo = Math.min(...points.map(p => p.price)), hi = Math.max(...points.map(p => p.price));
  const ticks = axis ? ticksFor(lo, hi) : [lo, hi];
  const min = ticks[0], max = ticks[ticks.length - 1];
  const x = (i) => ((t[i] - t[0]) / (t[t.length - 1] - t[0])) * W;
  const y = (v) => (max === min ? H / 2 : PAD + (1 - (v - min) / (max - min)) * (H - PAD * 2));
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)} ${y(p.price).toFixed(2)}`).join('');
  const i = at != null && at < points.length ? at : points.length - 1;
  const p = points[i];
  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    for (let k = 1; k < points.length; k++) if (Math.abs(x(k) - px) < Math.abs(x(best) - px)) best = k;
    setAt(best);
  };
  const middle = t[0] + (t[t.length - 1] - t[0]) / 2;
  const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

  return (
    <>
      <div className={axis ? 'pr-chart' : undefined}>
        {axis && <div className="pr-ticks" aria-hidden="true">{ticks.map(v => <span key={v} style={{ top: `${y(v)}%` }}>{axisMoney(v, ticks[1] - ticks[0])}</span>)}</div>}
        <div className="pr-plot" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} role="img"
          aria-label={`${label} from ${fmt$(points[0].price)} to ${fmt$(points[points.length - 1].price)}; low ${fmt$(lo)}, high ${fmt$(hi)}`}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
            {axis ? ticks.map(v => <path key={v} className="pr-grid" d={`M0 ${y(v)}L${W} ${y(v)}`} />)
              : <path className="pr-area" d={`${line}L${W} ${H}L0 ${H}Z`} />}
            <path className="pr-line" d={line} />
          </svg>
          {at != null && <span className="pr-cross" style={{ left: `${x(i)}%` }} />}
          <span className="pr-dot" style={{ left: `${x(i)}%`, top: `${y(p.price)}%` }} />
          {at != null && (
            <span className="pr-tip" style={{ left: `clamp(60px, ${x(i)}%, calc(100% - 60px))` }}><b>{fmt$(p.price)}</b> {day(p.date)}</span>
          )}
        </div>
        {axis && <div className="pr-dates" aria-hidden="true"><span>{day(points[0].date)}</span><span>{day(isoDay(middle))}</span><span>{day(points[points.length - 1].date)}</span></div>}
      </div>
      {!axis && <div className="pr-foot"><span>Low {fmt$(lo)}</span><span>High {fmt$(hi)}</span></div>}
      <details className="pr-data">
        <summary>{label} as a table</summary>
        <table><tbody>{[...points].reverse().map(q => <tr key={q.date}><th scope="row">{day(q.date, true)}</th><td>{fmt$(q.price)}</td></tr>)}</tbody></table>
      </details>
    </>
  );
}

/** One card's price over time, for the card window. Renders nothing without history. */
export default function PriceTrend({ card }) {
  const history = usePriceHistory(useGame());
  const points = card?.tcgplayer_id != null ? seriesFor(history, card.tcgplayer_id) : [];
  if (points.length < 2) return null;
  const month = priceChange(history, card.tcgplayer_id, 30);
  return (
    <section className="pr" aria-label="Price history">
      <header>
        <h3>Price since {day(points[0].date, true)}</h3>
        {month && <span>30 days <Delta diff={month.diff} share={month.pct} /></span>}
      </header>
      <TrendPlot points={points} />
    </section>
  );
}

/** What moved most among [{ card, qty }], with the total change. */
export function PriceMovers({ items, title, onOpenCard, limit = 6 }) {
  const history = usePriceHistory(useGame());
  const [days, setDays] = useState(30);
  if (!history || history.dates.length < 2) return null;
  const { rows, total } = priceMoves(history, items, days);
  if (!total.from) return null;
  return (
    <div className="pr-movers">
      <header>
        <h3>{title}</h3>
        <div className="seg" role="group" aria-label="Over the last">
          {[7, 30, 90].map(d => <button key={d} className={days === d ? 'active' : ''} aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>)}
        </div>
      </header>
      <p>In total <Delta diff={total.diff} share={total.from ? total.diff / total.from : null} /></p>
      {rows.length ? (
        <ul>
          {rows.slice(0, limit).map(r => (
            <li key={r.card.id}>
              <button onClick={() => onOpenCard?.(r.card)}>
                <span className="pr-name">{r.card.name}{r.qty > 1 && <small> ×{r.qty}</small>}</span>
                <span className="pr-now">{fmt$(r.from)} → {fmt$(r.to)}</span>
                <Delta diff={r.diff} share={r.pct} />
              </button>
            </li>
          ))}
        </ul>
      ) : <p>No card moved by 25¢ or more.</p>}
    </div>
  );
}
