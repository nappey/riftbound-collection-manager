import { useGame } from '../games/GameContext';

const sortsFor = (costLabel) => [
  { value: 'collector_number', label: 'Number' },
  { value: 'name', label: 'Name' },
  { value: 'rarity', label: 'Rarity' },
  { value: 'energy', label: costLabel },
  { value: 'price', label: 'Price' },
  { value: 'count', label: 'Copies owned' },
];

// Sort order for the collection, next to the cards it sorts.
export default function SortControl({ sort, onChange }) {
  const game = useGame();
  const asc = sort.dir === 'asc';
  return (
    <div className="sort-control">
      <label>
        <span>Sort</span>
        <select
          className="select-mini"
          value={sort.field}
          onChange={(e) => onChange({ field: e.target.value, dir: e.target.value === 'price' ? 'desc' : sort.dir })}
        >
          {sortsFor(game.costLabel).map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </label>
      <button
        className="sort-dir-btn"
        onClick={() => onChange({ ...sort, dir: asc ? 'desc' : 'asc' })}
        aria-label={asc ? 'Ascending order. Switch to descending' : 'Descending order. Switch to ascending'}
        title={asc ? 'Ascending' : 'Descending'}
      >
        {asc ? '↑' : '↓'}
      </button>
    </div>
  );
}
