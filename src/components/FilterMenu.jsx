import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// A filter as one compact button: it names the filter, or shows the picked
// value, and opens its choices below. `children` replaces the option list. With
// `values` + `onToggle` + `onClear` several can be on, and the menu stays open.
export default function FilterMenu({ label, value, valueLabel, options = [], counts = {}, dotted = false, onChange, children, values, onToggle, onClear, className = '' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const btnRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);
  // Near the window's right edge, open leftwards instead.
  const menuRef = useRef(null);
  useLayoutEffect(() => {
    const m = menuRef.current;
    if (open && m && m.getBoundingClientRect().right > window.innerWidth - 16) m.classList.add('end');
  }, [open]);
  const close = () => { setOpen(false); btnRef.current?.focus(); };
  const pick = (v) => { onChange(v); close(); };
  const onKeyDown = (e) => {
    if (!open) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...ref.current.querySelectorAll('.fm-row')];
    if (!rows.length) return;
    e.preventDefault();
    const at = rows.indexOf(document.activeElement);
    rows[(at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus();
  };
  const multi = !!values;
  const on = multi ? values.length > 0 : !!value;
  const shown = multi ? `${values[0]}${values.length > 1 ? ` +${values.length - 1}` : ''}` : valueLabel;
  const row = (v, text) => (
    <button key={v} type="button" className="fm-row" aria-pressed={multi ? (v === '' ? !on : values.includes(v)) : value === v} onClick={() => (!multi ? pick(v) : v === '' ? onClear() : onToggle(v))}>
      {dotted && v && <span className="chip-dot" style={{ '--c': `var(--d-${v.toLowerCase()})` }} />}
      <span className="fm-text">{text}</span>
      {counts[v] != null && <span className="fm-count">{counts[v]}</span>}
    </button>
  );
  return (
    <div className={`fm ${className}`} ref={ref} onKeyDown={onKeyDown} onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <button
        ref={btnRef} type="button" className={`fm-btn${on ? ' active' : ''}`} aria-expanded={open}
        aria-label={on ? `${label}: ${multi ? values.join(', ') : valueLabel}` : label} onClick={() => setOpen((o) => !o)}
      >
        {on ? shown : label}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="fm-menu" ref={menuRef} role="group" aria-label={label}>
          {children ?? <>{row('', 'Any')}{options.map((o) => (typeof o === 'string' ? row(o, o) : row(o.value, o.label)))}</>}
        </div>
      )}
    </div>
  );
}
