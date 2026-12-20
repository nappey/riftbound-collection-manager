import { useEffect, useId, useRef, useState } from 'react';
import './modals.css';

/**
 * A "⋯" button with a small menu of secondary actions.
 * items: [{ label, onSelect, hint?, danger?, disabled? } | 'divider']
 * Keyboard: Enter/Space/↓ opens, ↑↓ move, Esc closes, Tab leaves.
 */
export default function OverflowMenu({ items, label = 'More actions', className = '', align = 'right', trigger = '⋯' }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    // Focus the first item when the menu opens.
    wrapRef.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const entries = () => [...(wrapRef.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') ?? [])];
  function onMenuKey(e) {
    const list = entries();
    const i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1]?.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); btnRef.current?.focus(); }
    else if (e.key === 'Tab') setOpen(false);
  }

  return (
    <div className={`om-wrap ${className}`} ref={wrapRef}>
      <button
        ref={btnRef}
        className={`btn ghost btn-sq om-btn${open ? ' active' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={label}
        title={label}
        onClick={() => setOpen(o => !o)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); } }}
      >{trigger}</button>
      {open && (
        <div className={`om-menu ${align}`} role="menu" id={menuId} aria-label={label} onKeyDown={onMenuKey}>
          {items.filter(Boolean).map((it, i) => (it === 'divider'
            ? <div key={`d${i}`} className="om-div" role="separator" />
            : (
              <button
                key={it.label}
                role="menuitem"
                className={`om-item${it.danger ? ' danger' : ''}`}
                disabled={it.disabled}
                onClick={() => { setOpen(false); it.onSelect(); }}
              >
                <span>{it.label}</span>
                {it.hint && <span className="om-hint">{it.hint}</span>}
              </button>
            )))}
        </div>
      )}
    </div>
  );
}
