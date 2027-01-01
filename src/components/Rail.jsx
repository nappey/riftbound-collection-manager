import SyncIndicator from './SyncIndicator';

const icon = (children) => (
  <svg className="tab-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

const PAGE_ICONS = {
  collection: icon(<><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>),
  entry: icon(<><path d="M12 5v14M5 12h14" /></>),
  shopping: icon(<><circle cx="9" cy="20" r="1" /><circle cx="17" cy="20" r="1" /><path d="M3 4h2l2.4 11h10.2L20 7.5H6" /></>),
  stats: icon(<path d="M5 20v-8M12 20V5M19 20v-5" />),
  export: icon(<><path d="M12 15V4" /><path d="m7.5 8.5 4.5-4.5 4.5 4.5" /><path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" /></>),
  decks: icon(<><rect x="8" y="3" width="12" height="15" rx="2" /><path d="M4 7v12a2 2 0 0 0 2 2h9" /></>),
  deckcheck: icon(<><path d="m4 6 1.5 1.5L8 5M4 13l1.5 1.5L8 12M12 6.5h8M12 13.5h8M12 20h8" /></>),
  trade: icon(<><path d="M4 8h15l-3.5-3.5" /><path d="M20 16H5l3.5 3.5" /></>),
  merchant: icon(<><path d="M4 9.5 5.5 4h13L20 9.5" /><path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0" /><path d="M5.5 12.5V20h13v-7.5" /></>),
  friends: icon(<><circle cx="9" cy="8" r="3.2" /><path d="M3 20a6 6 0 0 1 12 0" /><path d="M16 4.8a3.2 3.2 0 0 1 0 6.4M18 14.4a6 6 0 0 1 3 5.6" /></>),
  settings: icon(<><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.5" /><circle cx="8" cy="17" r="2.5" /></>),
};
PAGE_ICONS['friends-home'] = PAGE_ICONS.friends;
PAGE_ICONS['friends-decks'] = PAGE_ICONS.decks;
PAGE_ICONS['friends-borrow'] = PAGE_ICONS.trade;
PAGE_ICONS['friends-wanted'] = icon(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>);

function Item({ id, label, badge, active, collapsed, onSelect }) {
  return (
    <button
      type="button" className="rail-item" aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? label : undefined} title={collapsed ? label : undefined}
      onClick={() => onSelect(id)}
    >
      {PAGE_ICONS[id]}
      <span className="rail-label">{label}</span>
      {badge != null && <span className="rail-badge">{badge}</span>}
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
        <svg className="tab-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" /></svg>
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
