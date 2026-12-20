import { useEffect, useRef } from 'react';
import { printingLabel } from '../utils/printings';
import { CopyControls } from './CardItem';

// Every printing of a card, in its window: picture, label, price and copies.
// Picking one shows it in the window.
export default function PrintingsList({ card, printings, collection, foilCollection, prices, onAdjust, onAdjustFoil, onPick }) {
  const listRef = useRef(null);
  // Keep the picked printing in view without moving the window itself.
  useEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector('.current');
    if (!row) return;
    const a = list.getBoundingClientRect();
    const b = row.getBoundingClientRect();
    if (b.top < a.top || b.bottom > a.bottom) list.scrollTop += b.top - a.top;
  }, [card.id]);

  return (
    <div className="printings">
      <div className="printings-head">{printings.length === 1 ? 'Your copies' : `${printings.length} printings`}</div>
      <div className="printings-list" ref={listRef}>
        {printings.map((p) => {
          const price = prices[p.tcgplayer_id];
          const value = price?.normal?.market ?? price?.foil?.market;
          const current = p.id === card.id;
          return (
            <div key={p.id} className={`printing-row${current ? ' current' : ''}`}>
              <button className="printing-pick" onClick={() => onPick(p)} aria-current={current || undefined}>
                <span className="printing-thumb">{p.media?.image_url && <img src={p.media.image_url} alt="" loading="lazy" />}</span>
                <span className="printing-text">
                  <b>{printingLabel(p)}</b>
                  <span>#{String(p.collector_label ?? p.collector_number).split('/')[0]}{value != null && ` · $${value.toFixed(2)}`}</span>
                </span>
              </button>
              <CopyControls
                card={p}
                count={collection[p.id] ?? 0}
                foilCount={foilCollection[p.id] ?? 0}
                onAdjust={onAdjust}
                onAdjustFoil={onAdjustFoil}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
