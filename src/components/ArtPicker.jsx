import { useRef } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { isStandInArt, printingLabel } from '../utils/printings';
import './modals.css';

/** Pick which printing's art a deck shows for a card, in a window of its own. */
export default function ArtPicker({ card, printings, currentId, onPick, onClose }) {
  const ref = useRef(null);
  useModalFocus(ref);
  return (
    <div className="pt-overlay art-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pt-dialog art-dialog" role="dialog" aria-modal="true" aria-label={`Choose art for ${card.name}`} tabIndex={-1} ref={ref}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <header className="pt-head">
          <div><h2>Choose art</h2><p>{card.name} · {printings.length} printings</p></div>
          <button className="pt-x" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div className="art-grid">
          {printings.map((p) => {
            const current = p.id === currentId;
            return (
              <button key={p.id} className={`art-opt${current ? ' current' : ''}`} aria-pressed={current} onClick={() => onPick(p.id)}>
                <span className="art-img">
                  {p.media?.image_url ? <img src={p.media.image_url} alt="" loading="lazy" /> : <span>No picture</span>}
                  {current && <span className="art-badge">In use</span>}
                </span>
                <span className="art-label">{printingLabel(p)}</span>
                {isStandInArt(p) && <small>No photo yet, regular art shown</small>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
