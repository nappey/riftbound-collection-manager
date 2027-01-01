import CardImg from './CardImg';
import { useMemo, useState } from 'react';
import { adjustNodeCard, nodeList, playRates } from '../utils/deckBuilds';
import './cardStats.css';
import { fold, searcher } from '../utils/search';

const FLAG = {
  missing: ['Not in core', 'Most builds play it, but the core doesn’t'],
  more: ['Core plays fewer', 'Builds play more copies than the core'],
  rare: ['Rarely played', 'In the core, but under half of the builds play it'],
};
const FILTERS = [['all', 'All cards'], ['missing', 'Often played, not in core'], ['core', 'In the core'], ['out', 'Outside the core']];
const pct = (x) => `${Math.round(x * 100)}%`;
const copies = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

// How often each card shows up across a deck's builds, next to what the core
// plays, so cards that have earned a core slot stand out.
export default function CardStats({ deck, cardById, artOf, costOf, typeOf, capOf, mutateDeck, onOpenCard, onCompare, onStart }) {
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [side, setSide] = useState(false);
  const [retired, setRetired] = useState(false);
  const [sort, setSort] = useState({ key: 'share', dir: -1 });

  const nodes = useMemo(() => deck.builds?.nodes ?? [], [deck.builds]);
  const { builds, rows } = useMemo(() => {
    const lists = new Map(nodes.map(n => [n.id, nodeList(deck, n)]));
    const r = playRates(nodes, lists, { sideboard: side, includeRetired: retired });
    return { builds: r.builds, rows: r.rows.map(x => ({ ...x, card: cardById.get(x.id) })).filter(x => x.card) };
  }, [deck, nodes, side, retired, cardById]);
  const core = nodes.find(n => n.kind === 'core') ?? null;
  const hasRetired = nodes.some(n => n.kind === 'build' && n.status === 'retired');

  if (!deck.builds) {
    return (
      <div className="cs-empty">
        <h3>See which cards your builds agree on</h3>
        <p>Card stats compare the builds of this deck: how many play each card, how many copies on average, and whether it’s in your core. Start a build tree, then add a second build to compare.</p>
        <button className="btn primary" onClick={onStart}>Start a build tree</button>
        {onCompare && <button className="btn" onClick={onCompare}>Compare with another list</button>}
      </div>
    );
  }

  const sorters = {
    name: (a, b) => b.card.name.localeCompare(a.card.name),
    share: (a, b) => a.share - b.share || a.avg - b.avg,
    avg: (a, b) => a.avg - b.avg || a.share - b.share,
    core: (a, b) => a.core - b.core || a.share - b.share,
  };
  const matches = searcher(q);
  const match = { all: () => true, missing: (r) => r.flag === 'missing', core: (r) => r.core > 0, out: (r) => r.core === 0 };
  const shown = rows
    .filter(r => match[filter](r) && (!matches || matches(r.card.name) || fold(typeOf(r.card)) === fold(q)))
    .sort((a, b) => sort.dir * sorters[sort.key](a, b) || a.card.name.localeCompare(b.card.name));
  const missing = rows.filter(r => r.flag === 'missing');

  // Match the core to what the builds that play this card run on average.
  const target = (r) => Math.min(capOf(r.card), Math.max(1, Math.round(r.avgPlayed)));
  const setCore = (r, qty) => mutateDeck(d => adjustNodeCard(d, core.id, 'main', r.id, qty - r.core, capOf(r.card)));
  const th = (key, label, title) => (
    <th className={`cs-num${sort.key === key ? ' on' : ''}${key === 'name' ? ' cs-name' : ''}`} aria-sort={sort.key === key ? (sort.dir < 0 ? 'descending' : 'ascending') : undefined}>
      <button title={title} onClick={() => setSort(s => ({ key, dir: s.key === key ? -s.dir : -1 }))}>
        {label}<i aria-hidden="true">{sort.key === key ? (sort.dir < 0 ? '▾' : '▴') : ''}</i>
      </button>
    </th>
  );

  return (
    <section className="cs" aria-label="Card stats">
      <div className="cs-sum">
        <div><b>{builds.length}</b><span>build{builds.length === 1 ? '' : 's'} compared</span></div>
        <div><b>{rows.filter(r => builds.length && r.n === builds.length).length}</b><span>cards in every build</span></div>
        <button className={`${missing.length ? 'hot' : ''}${filter === 'missing' ? ' on' : ''}`} aria-pressed={filter === 'missing'} onClick={() => setFilter(f => (f === 'missing' ? 'all' : 'missing'))}>
          <b>{missing.length}</b><span>played in 60%+ of builds but not in the core</span>
        </button>
      </div>
      {builds.length < 2 && <p className="cs-hint">Add a second build in the <b>Builds</b> tab to compare. With {builds.length === 1 ? 'one build every card reads 100%' : 'no active builds there’s nothing to count'}.</p>}

      <div className="cs-tools">
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search name or type…" aria-label="Search cards" />
        <select value={filter} onChange={e => setFilter(e.target.value)} aria-label="Which cards to show">
          {FILTERS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <label><input type="checkbox" checked={side} onChange={e => setSide(e.target.checked)} /> Count sideboards</label>
        {onCompare && <button className="btn" onClick={onCompare}>Compare two lists</button>}
        {hasRetired && <label><input type="checkbox" checked={retired} onChange={e => setRetired(e.target.checked)} /> Include retired builds</label>}
      </div>

      {shown.length ? (
        <div className="cs-scroll" tabIndex={0} role="region" aria-label="Card play rates, scrolls sideways">
          <table className="cs-table">
            <thead>
              <tr>
                {th('name', 'Card')}
                {th('share', 'Played in', 'Share of builds that play the card')}
                {th('avg', 'Avg copies', 'Average copies over every build, counting 0 where it isn’t played')}
                {th('core', 'Core', 'Copies in the core')}
                {builds.map(b => <th key={b.id} className="cs-build" title={b.name}><span>{b.name || 'Untitled'}</span></th>)}
                <th><span className="cs-sr">Core action</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map(r => {
                const img = artOf(r.card).media?.image_url;
                const to = target(r);
                return (
                  <tr key={r.id} className={r.flag ?? ''}>
                    <th scope="row" className="cs-name">
                      <button onClick={() => onOpenCard(r.card, shown.map(x => x.id))} title={`${r.card.name} — card info`}>
                        {img ? <CardImg src={img} alt="" w={120} /> : <span className="cs-ph" />}
                        <span className="cs-title">
                          <b>{r.card.name}</b>
                          <small>{[costOf(r.card), typeOf(r.card)].filter(x => x != null).join(' · ')}</small>
                          {r.flag && <em className={r.flag} title={FLAG[r.flag][1]}>{FLAG[r.flag][0]}</em>}
                        </span>
                      </button>
                    </th>
                    <td className="cs-share">
                      <b>{pct(r.share)}</b><small>{r.n} of {builds.length}</small>
                      <span className="cs-bar" aria-hidden="true"><i style={{ width: pct(r.share) }} /></span>
                    </td>
                    <td className="cs-num"><b>{copies(r.avg)}</b>{r.n > 0 && r.n < builds.length && <small>{copies(r.avgPlayed)} when played</small>}</td>
                    <td className="cs-num">{r.core ? <b>{r.core}</b> : <span className="cs-none">–</span>}</td>
                    {r.per.map((n, i) => (
                      <td key={builds[i].id} className={`cs-cell${n ? ' has' : ''}`} style={n ? { '--a': `${4 + Math.min(n, 3) * 10}%` } : undefined}>{n || <span className="cs-none">·</span>}</td>
                    ))}
                    <td className="cs-act">
                      {core && r.n > 0 && to > r.core && <button className="btn" onClick={() => setCore(r, to)}>{r.core ? `Core to ×${to}` : `Add ×${to} to core`}</button>}
                      {core && r.flag === 'rare' && <button className="btn ghost" onClick={() => setCore(r, 0)}>Drop from core</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="cs-hint">{filter === 'missing' && !matches ? 'No card is played in 60% or more of your builds without being in the core.' : 'No cards match.'}</p>}
    </section>
  );
}
