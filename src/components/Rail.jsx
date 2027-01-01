import NavIcon from './NavIcon';
import SyncIndicator from './SyncIndicator';

function Item({ id, label, badge, active, collapsed, onSelect }) {
  return (
    <button
      type="button" className="rail-item" aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? (badge === 'Live' ? `${label}, live` : label) : undefined} title={collapsed ? label : undefined}
      onClick={() => onSelect(id)}
    >
      <NavIcon id={id} />
      <span className="rail-label">{label}</span>
      {badge != null && <span className={`rail-badge${badge === 'Live' ? ' live' : ''}`}>{badge}</span>}
    </button>
  );
}

// Desktop navigation: every page one click away, grouped, in a column that can
// be narrowed to icons. Phones use the bottom bar instead.
export default function Rail({ groups, active, badges, collapsed, onToggle, onSelect, onSearch, logo, isMac }) {
  return (
    <aside className={`rail${collapsed ? ' collapsed' : ''}`}>
      <div className="rail-top">
        <img className="brand-mark" src={logo} alt="" />
        <span className="brand-name rail-label">Card Manager</span>
        <button className="rail-toggle" onClick={onToggle} aria-expanded={!collapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><path d="M9.5 5v14" /></svg>
        </button>
      </div>
      <button className="rail-search" onClick={onSearch} aria-label="Search cards, decks and pages" title={collapsed ? 'Search' : undefined}>
        <NavIcon id="search" />
        <span className="rail-label">Search</span>
        <kbd className="rail-label">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      <nav className="rail-nav" aria-label="Pages">
        {groups.map((g) => (
          <div key={g.id} className="rail-group" role="group" aria-label={g.label}>
            <span className="rail-heading" aria-hidden="true">{g.label}</span>
            {g.pages.map(([id, label]) => (
              <Item key={id} id={id} label={label} badge={badges[id]} active={active === id} collapsed={collapsed} onSelect={onSelect} />
            ))}
          </div>
        ))}
      </nav>
      <div className="rail-foot">
        <SyncIndicator onClick={() => onSelect('settings')} />
        <Item id="settings" label="Settings" active={active === 'settings'} collapsed={collapsed} onSelect={onSelect} />
      </div>
    </aside>
  );
}
