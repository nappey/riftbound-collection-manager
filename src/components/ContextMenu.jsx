import { useEffect, useLayoutEffect, useRef } from 'react';
import './modals.css';

/**
 * A right-click menu at a screen point. Shares the ⋯ menu's look.
 * items: [{ label, onSelect, hint?, danger?, disabled?, checked? } | 'divider' | { heading }
 *         | { heading, choices: [{ label, checked, onSelect }] }]  (a row of radio chips)
 * Closes on outside click, Esc, scroll, resize or after picking an item.
 */
export default function ContextMenu({ x, y, items, label = 'Actions', onClose }) {
  const ref = useRef(null);
  // Parents pass a fresh onClose each render; read the latest without re-binding listeners.
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });

  // Keep the menu on screen: flip left/up when it would overflow.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const left = x + r.width > window.innerWidth - 8 ? Math.max(8, x - r.width) : x;
    const top = y + r.height > window.innerHeight - 8 ? Math.max(8, window.innerHeight - r.height - 8) : y;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, [x, y]);

  useEffect(() => {
    const el = ref.current;
    el?.querySelector('[role^="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
    const onClose = () => closeRef.current();
    const onDown = (e) => { if (!el?.contains(e.target)) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    const close = (e) => { if (!el?.contains(e?.target)) onClose(); };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    document.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      document.removeEventListener('scroll', close, true);
    };
  }, []);

  function onMenuKey(e) {
    const list = [...(ref.current?.querySelectorAll('[role^="menuitem"]:not(:disabled)') ?? [])];
    const i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1]?.focus(); }
    else if (e.key === 'Tab') onClose();
  }

  return (
    <div
      ref={ref}
      className="om-menu cm-menu"
      role="menu"
      aria-label={label}
      style={{ left: x, top: y }}
      onKeyDown={onMenuKey}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.filter(Boolean).map((it, i) => {
        if (it === 'divider') return <div key={`d${i}`} className="om-div" role="separator" />;
        if (it.choices) {
          return (
            <div key={`c${i}`} className="cm-choices" role="group" aria-label={it.heading}>
              <span className="cm-heading">{it.heading}</span>
              <div className="cm-chips">
                {it.choices.map(ch => (
                  <button
                    key={ch.label}
                    role="menuitemradio"
                    aria-checked={!!ch.checked}
                    className={`cm-chip${ch.checked ? ' on' : ''}${ch.className ? ` ${ch.className}` : ''}`}
                    onClick={() => { onClose(); ch.onSelect(); }}
                  >{ch.label}</button>
                ))}
              </div>
            </div>
          );
        }
        if (it.heading) return <div key={`h${i}`} className="cm-heading" role="presentation">{it.heading}</div>;
        const checkable = it.checked != null;
        return (
          <button
            key={`${it.label}-${i}`}
            role={checkable ? 'menuitemradio' : 'menuitem'}
            aria-checked={checkable ? !!it.checked : undefined}
            className={`om-item${it.danger ? ' danger' : ''}${checkable ? ' cm-check' : ''}`}
            disabled={it.disabled}
            onClick={() => { onClose(); it.onSelect(); }}
          >
            <span>{checkable && <i className="cm-mark" aria-hidden="true">{it.checked ? '●' : ''}</i>}{it.label}</span>
            {it.hint && <span className="om-hint">{it.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}
