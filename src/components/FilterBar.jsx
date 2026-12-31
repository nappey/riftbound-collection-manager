import { useMemo } from 'react';
import { useGame } from '../games/GameContext';
import FilterMenu from './FilterMenu';

const STATUSES = [
  { value: 'owned', label: 'Owned' },
  { value: 'missing', label: 'Missing' },
  { value: 'playset', label: 'Playset' },
  { value: 'incomplete', label: 'Incomplete' },
];
const PRICE_RANGES = [
  { label: 'Under $1', min: '', max: '0.99' },
  { label: '$1–$5', min: '1', max: '5' },
  { label: '$5–$20', min: '5', max: '20' },
  { label: '$20+', min: '20', max: '' },
];

// Quick ranges plus boxes for any other range.
function PriceFilter({ min, max, loading, onChange }) {
  const any = min !== '' || max !== '';
  const box = (label, value, set) => (
    <label className="price-box">
      <span aria-hidden="true">$</span>
      <input
        type="number" inputMode="decimal" min="0" step="any"
        placeholder={label} aria-label={`${label} price in dollars`}
        value={value} onChange={(e) => set(e.target.value)}
      />
    </label>
  );
  return (
    <div className="filter-group">
      <div className="filter-group-head">
        <span className="filter-label" title="Price of one copy: the regular printing, or the foil when a card only comes in foil">Price</span>
        {any && <button className="filter-clear-link" onClick={() => onChange('', '')}>Clear</button>}
      </div>
      <div className="chip-list">
        <button aria-pressed={!any} className={`chip${!any ? ' active' : ''}`} onClick={() => onChange('', '')}>All</button>
        {PRICE_RANGES.map((r) => {
          const on = any && min === r.min && max === r.max;
          return (
            <button key={r.label} aria-pressed={on} className={`chip${on ? ' active' : ''}`} onClick={() => (on ? onChange('', '') : onChange(r.min, r.max))}>{r.label}</button>
          );
        })}
      </div>
      <div className="price-boxes">
        {box('Min', min, (v) => onChange(v, max))}
        <span>to</span>
        {box('Max', max, (v) => onChange(min, v))}
      </div>
      {any && loading && <div className="price-note" role="status">Prices are still loading…</div>}
    </div>
  );
}

function FilterGroup({ label, options, value, allLabel = 'All', onChange, counts = {}, dotted = [] }) {
  return (
    <div className="filter-group" role="group" aria-label={label}>
      <div className="filter-group-head">
        <span className="filter-label">{label}</span>
        {value && <button className="filter-clear-link" onClick={() => onChange('')}>Clear</button>}
      </div>
      <div className="chip-list">
        <button
          aria-pressed={!value} className={`chip${!value ? ' active' : ''}`}
          onClick={() => onChange('')}
        >{allLabel}</button>
        {options.map((opt) => {
          const v = typeof opt === 'string' ? opt : opt.value;
          const l = typeof opt === 'string' ? opt : opt.label;
          const count = counts[v] ?? counts[v?.toLowerCase()];
          return (
            <button
              key={v}
              aria-pressed={value === v} className={`chip${value === v ? ' active' : ''}`}
              onClick={() => onChange(value === v ? '' : v)}
            >
              {v !== 'all' && dotted.includes(v) && (
                <span className="chip-dot" style={{'--c': `var(--d-${v.toLowerCase()})`}}></span>
              )}
              {l}
              {count != null && <span className="chip-num">{count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// `menus`: one compact button per filter (desktop toolbar). Otherwise every
// choice is laid out (the phone's filter sheet).
export default function FilterBar({ filters, onChange, allCards = [], pricesLoading = false, menus = false, priceLabel = '' }) {
  const game = useGame();
  const factions = game.faction.neutral
    ? [...game.faction.values, game.faction.neutral].sort()
    : game.faction.values;
  function set(key, val) {
    onChange({ ...filters, [key]: val });
  }

  const counts = useMemo(() => {
    const t = {}, r = {}, d = {};
    allCards.forEach(c => {
      const type = c.classification?.type;
      if (type) t[type] = (t[type] || 0) + 1;
      const rarity = c.classification?.rarity;
      if (rarity) r[rarity] = (r[rarity] || 0) + 1;
      const domains = c.classification?.domain ?? [];
      domains.forEach(dom => { d[dom] = (d[dom] || 0) + 1; });
    });
    return { t, r, d };
  }, [allCards]);

  if (menus) {
    const status = filters.status === 'all' ? '' : filters.status;
    return (
      <div className="filter-menus" role="group" aria-label="Filters">
        <FilterMenu label="Status" value={status} valueLabel={STATUSES.find((s) => s.value === status)?.label} options={STATUSES} onChange={(v) => set('status', v || 'all')} />
        <FilterMenu label="Type" value={filters.type} valueLabel={filters.type} options={game.types} counts={counts.t} onChange={(v) => set('type', v)} />
        <FilterMenu label="Rarity" value={filters.rarity} valueLabel={filters.rarity} options={game.rarities} counts={counts.r} onChange={(v) => set('rarity', v)} />
        <FilterMenu label={game.faction.label} value={filters.domain} valueLabel={filters.domain} options={factions} counts={counts.d} dotted onChange={(v) => set('domain', v)} />
        <FilterMenu label="Price" value={priceLabel} valueLabel={priceLabel}>
          <PriceFilter
            min={filters.priceMin} max={filters.priceMax} loading={pricesLoading}
            onChange={(priceMin, priceMax) => onChange({ ...filters, priceMin, priceMax })}
          />
        </FilterMenu>
      </div>
    );
  }

  return (
    <aside className="sidebar" aria-label="Filters">
      <FilterGroup
        label="Status"
        options={STATUSES}
        value={filters.status === 'all' ? '' : filters.status}
        allLabel="All"
        onChange={(v) => set('status', v || 'all')}
      />
      <FilterGroup
        label="Type"
        options={game.types}
        value={filters.type}
        onChange={(v) => set('type', v)}
        counts={counts.t}
      />
      <FilterGroup
        label="Rarity"
        options={game.rarities}
        value={filters.rarity}
        onChange={(v) => set('rarity', v)}
        counts={counts.r}
      />
      <FilterGroup
        label={game.faction.label}
        options={factions}
        value={filters.domain}
        onChange={(v) => set('domain', v)}
        counts={counts.d}
        dotted={factions}
      />
      <PriceFilter
        min={filters.priceMin}
        max={filters.priceMax}
        loading={pricesLoading}
        onChange={(priceMin, priceMax) => onChange({ ...filters, priceMin, priceMax })}
      />
    </aside>
  );
}
