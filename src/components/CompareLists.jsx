import { useMemo, useRef, useState } from 'react';
import { averageCost, compareZone } from '../utils/compareLists';
import { deckFromImport } from '../utils/parseDeckList';
import { useGame } from '../games/GameContext';
import { useModalFocus } from '../hooks/useModalFocus';
import './modals.css';
import './compare.css';

const PASTE = 'paste';
const ZONES = [['main', 'Main deck & battlefields'], ['sideboard', 'Sideboard'], ['bench', 'Bench']];

/**
 * Any two lists side by side: builds, saved versions, other decks, or a pasted
 * decklist. `sources` is [{ id, group, name, list }]; the first two are picked
 * to start with.
 */
export default function CompareLists({ sources, nameMap, cardById, costOf, onOpenCard, onClose }) {
  const game = useGame();
  const ref = useRef(null);
  useModalFocus(ref);
  const [pick, setPick] = useState({ a: sources[0]?.id, b: sources[1]?.id ?? PASTE });
  const [text, setText] = useState({ a: '', b: '' });
  const [zone, setZone] = useState('main');
  const groups = useMemo(() => {
    const m = new Map();
    for (const s of sources) m.set(s.group, [...(m.get(s.group) ?? []), s]);
    return [...m];
  }, [sources]);

  const resolve = (side) => {
    if (pick[side] !== PASTE) return sources.find(s => s.id === pick[side]) ?? null;
    if (!text[side].trim()) return null;
    const r = deckFromImport(text[side], nameMap, game);
    return { name: r.name || 'Pasted list', list: r, unknown: r.unknown.length, empty: !r.matchedCount };
  };
  const A = resolve('a'), B = resolve('b');
  const diff = A && B && compareZone(A.list[zone], B.list[zone]);
  const cost = (s) => averageCost(s.list.main, (id) => costOf(cardById.get(id) ?? {}));
  const byCost = (x, y) => (costOf(cardById.get(x[0]) ?? {}) ?? 99) - (costOf(cardById.get(y[0]) ?? {}) ?? 99) || (cardById.get(x[0])?.name ?? '').localeCompare(cardById.get(y[0])?.name ?? '');

  const picker = (side, label) => (
    <div className="cl-pick">
      <label><span>{label}</span>
        <select value={pick[side]} onChange={(e) => setPick(p => ({ ...p, [side]: e.target.value }))}>
          {groups.map(([g, list]) => <optgroup key={g} label={g}>{list.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>)}
          <option value={PASTE}>Paste a decklist…</option>
        </select>
      </label>
      {pick[side] === PASTE && <textarea rows={5} value={text[side]} onChange={(e) => setText(t => ({ ...t, [side]: e.target.value }))} placeholder="Paste a decklist here" aria-label={`${label}: decklist`} spellCheck={false} />}
      {(side === 'a' ? A : B)?.unknown > 0 && <p className="cl-warn">{(side === 'a' ? A : B).unknown} line{(side === 'a' ? A : B).unknown === 1 ? '' : 's'} didn’t match a card.</p>}
    </div>
  );
  const column = (title, rows, cls) => {
    const list = [...rows].filter(([id]) => cardById.has(id)).sort(byCost);
    const ids = list.map(([id]) => id);
    return (
      <section className={cls}>
        <h3>{title} <small>{rows.reduce((n, [, q]) => n + q, 0)}</small></h3>
        {list.length ? (
          <ul>{list.map(([id, q]) => (
            <li key={id}><button onClick={() => onOpenCard(cardById.get(id), ids)}><b>{q}</b><span>{cardById.get(id).name}</span><small>{costOf(cardById.get(id)) ?? ''}</small></button></li>
          ))}</ul>
        ) : <p>None</p>}
      </section>
    );
  };

  return (
    <div className="pt-overlay cl-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pt-dialog cl" role="dialog" aria-modal="true" aria-label="Compare two lists" tabIndex={-1} ref={ref}
        onKeyDown={(e) => { if (e.key === 'Escape' && !document.querySelector('.card-modal')) onClose(); }}>
        <header className="pt-head">
          <div><h2>Compare two lists</h2><p>Builds, saved versions, other decks or a pasted decklist.</p></div>
          <button className="pt-x" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div className="cl-picks">
          {picker('a', 'First list')}
          <button className="btn cl-swap" onClick={() => { setPick(p => ({ a: p.b, b: p.a })); setText(t => ({ a: t.b, b: t.a })); }} aria-label="Swap the two lists" title="Swap">⇄</button>
          {picker('b', 'Second list')}
        </div>
        {!diff ? <p className="cs-hint">Choose or paste a second list to compare.</p> : (<>
          <div className="seg cl-zones" role="group" aria-label="Zone">
            {ZONES.map(([id, label]) => <button key={id} className={zone === id ? 'active' : ''} aria-pressed={zone === id} onClick={() => setZone(id)}>{label}</button>)}
          </div>
          <div className="cl-cols">
            {column(`Only in ${A.name}`, diff.onlyA, 'a')}
            {column('In both', diff.shared, 'both')}
            {column(`Only in ${B.name}`, diff.onlyB, 'b')}
          </div>
          <dl className="cl-sum">
            {[[A, diff.a], [B, diff.b]].map(([s, n], i) => (
              <div key={i}><dt>{s.name}</dt><dd>{n} card{n === 1 ? '' : 's'}{zone === 'main' && cost(s) != null ? ` · average cost ${cost(s).toFixed(1)}` : ''}</dd></div>
            ))}
          </dl>
        </>)}
      </div>
    </div>
  );
}
