import { useEffect, useRef, useState } from 'react';

const ZONES = [['main', 'Main'], ['sideboard', 'Side'], ['bench', 'Bench']];

/**
 * A row per deck zone with "+1 +2 +3" buttons that add that many copies there.
 * `qty` and `room` are { main, sideboard, bench }: copies already in the zone
 * and how many more it can take; `why` says what's stopping a full zone.
 * `onRemove` adds a − button to each row.
 */
export function ZoneAdd({ name, cap, qty, room, why = {}, onAdd, onRemove, className = '' }) {
  return (
    <div className={`za ${className}`} role="group" aria-label={`Add ${name} to the deck`}>
      {ZONES.map(([zone, label]) => (
        <div key={zone} className="za-row">
          <span className="za-label">
            {label}{qty[zone] > 0 && <b>×{qty[zone]}</b>}
            {why[zone] && <small>{why[zone]}</small>}
          </span>
          {onRemove && (
            <button className="za-btn minus" disabled={!qty[zone]} onClick={() => onRemove(zone)} aria-label={`Remove one from ${label}`}>−</button>
          )}
          {Array.from({ length: cap }, (_, i) => i + 1).map(n => (
            <button
              key={n} className="za-btn" disabled={n > room[zone]} onClick={() => onAdd(zone, n)}
              title={n > room[zone] ? why[zone] || `Only ${room[zone]} more fit${room[zone] === 1 ? 's' : ''}` : `Add ${n} to ${label}`}
              aria-label={`Add ${n} to ${label}`}
            >+{n}</button>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Wraps a list row's Add button; pointing at it with a mouse shows the zone buttons. */
export function ZoneAddHover({ enabled, children, ...zoneProps }) {
  const [hot, setHot] = useState(false);
  return (
    <span
      className="za-hover"
      onPointerEnter={enabled ? (e) => { if (e.pointerType === 'mouse') setHot(true); } : undefined}
      onPointerLeave={() => setHot(false)}
    >
      {enabled && hot && <ZoneAdd className="inline" {...zoneProps} />}
      {children}
    </span>
  );
}

/** The same choice as a sheet, for touch screens and the keyboard. */
export function ZoneAddSheet({ card, meta, onDetails, onClose, ...zoneProps }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const back = document.activeElement;
    ref.current?.focus({ preventScroll: true });
    const onKey = (e) => {
      // The card details window opens on top and handles its own Esc.
      if (e.key === 'Escape' && !document.querySelector('.card-modal')) closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      back?.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <div className="za-scrim" onClick={onClose}>
      <div className="za-sheet" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Add ${card.name}`} onClick={(e) => e.stopPropagation()}>
        <div className="za-sheet-head">
          {card.media?.image_url && <img src={card.media.image_url} alt="" />}
          <div className="za-sheet-title">
            <b>{card.name}</b>
            <span>{meta}</span>
            {onDetails && <button className="btn" onClick={onDetails}>Card info</button>}
          </div>
          <button className="za-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <ZoneAdd name={card.name} {...zoneProps} />
      </div>
    </div>
  );
}
