import { useRef, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import './modals.css';
import './matchups.css';

const shuffled = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const total = (m) => Object.values(m).reduce((n, q) => n + q, 0);
const same = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every(id => (a[id] ?? 0) === (b[id] ?? 0));

/**
 * Flashcards for siding: an opponent comes up, you choose what goes out and
 * what comes in, then check it against your plan.
 */
export default function SidingPractice({ plans, main, sideboard, cardById, onClose }) {
  const ref = useRef(null);
  useModalFocus(ref);
  const [order, setOrder] = useState(() => shuffled(plans));
  const [at, setAt] = useState(0);
  const [pick, setPick] = useState({ out: {}, in: {} });
  const [checked, setChecked] = useState(false);
  const [right, setRight] = useState(0);
  const plan = order[at];
  const opp = plan && cardById.get(plan.oppLegendId);

  const change = (side, id, max) => setPick(p => {
    const m = { ...p[side] };
    const n = ((m[id] ?? 0) + 1) % (max + 1); // tap through 0 → max → 0
    if (n) m[id] = n; else delete m[id];
    return { ...p, [side]: m };
  });
  const good = plan && same(pick.out, plan.out) && same(pick.in, plan.in);
  function check() { setChecked(true); if (good) setRight(n => n + 1); }
  function next() { setAt(i => i + 1); setPick({ out: {}, in: {} }); setChecked(false); }
  function again() { setOrder(shuffled(plans)); setAt(0); setRight(0); setPick({ out: {}, in: {} }); setChecked(false); }

  // A planned card the deck no longer holds still has to be listed to be answerable.
  const column = (side, title, zone) => {
    const ids = [...new Set([...Object.keys(zone), ...Object.keys(plan[side])])].filter(id => cardById.has(id))
      .sort((a, b) => cardById.get(a).name.localeCompare(cardById.get(b).name));
    return (
      <section>
        <h3>{title} <small>{total(pick[side])}</small></h3>
        <ul>
          {ids.map(id => {
            const n = pick[side][id] ?? 0, want = plan[side][id] ?? 0;
            const state = !checked ? (n ? ' on' : '') : n === want ? (want ? ' right' : '') : ' wrong';
            return (
              <li key={id}>
                <button className={`sp-card${state}`} disabled={checked} onClick={() => change(side, id, Math.max(zone[id] ?? 0, want))}
                  aria-label={`${cardById.get(id).name}: ${n} ${side === 'out' ? 'out' : 'in'}`}>
                  <span>{cardById.get(id).name}</span>
                  {checked && n !== want && <small>plan: {want}</small>}
                  <b>{n ? `${side === 'out' ? '−' : '+'}${n}` : ''}</b>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  };

  return (
    <div className="pt-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pt-dialog sp" role="dialog" aria-modal="true" aria-label="Practice siding" tabIndex={-1} ref={ref} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <header className="pt-head">
          <div>
            <h2>{plan ? `Siding vs ${opp?.name ?? 'Unknown legend'}` : 'Practice finished'}</h2>
            <p>{plan ? `${at + 1} of ${order.length} · ${right} right so far · tap a card to change its count` : `${right} of ${order.length} right`}</p>
          </div>
          <button className="pt-x" onClick={onClose} aria-label="Close">✕</button>
        </header>
        {plan ? (<>
          <div className="sp-cols">
            {column('out', 'Out of main', main)}
            {column('in', 'In from side', sideboard)}
          </div>
          <div className="sp-foot">
            <span role="status">{checked ? (good ? '✓ That matches your plan.' : '✕ Not quite. The planned counts are marked.') : total(pick.out) !== total(pick.in) ? `Out ${total(pick.out)}, in ${total(pick.in)}` : ''}</span>
            {checked
              ? <button className="btn primary" onClick={next}>{at + 1 < order.length ? 'Next' : 'Finish'}</button>
              : <button className="btn primary" onClick={check}>Check</button>}
          </div>
        </>) : (
          <div className="sp-foot"><button className="btn primary" onClick={again}>Go again</button><button className="btn" onClick={onClose}>Done</button></div>
        )}
      </div>
    </div>
  );
}
