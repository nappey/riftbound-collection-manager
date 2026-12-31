import CardImg from './CardImg';
import { useEffect, useRef, useState } from 'react';
import { isAlwaysFoil, isSingleton, isBattlefield, playsetTarget } from '../utils/playset';
import { isPromo, isStandInArt, printingLabel } from '../utils/printings';
import MerchantBtn from './MerchantBtn';

const Plus = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
    <path d="M12 5v14M5 12h14"/>
  </svg>
);
const Minus = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
    <path d="M5 12h14"/>
  </svg>
);

const Close = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
    <path d="M5 5l14 14M19 5L5 19"/>
  </svg>
);

function fmt(n) { return '$' + (Number(n) || 0).toFixed(2); }

function Stepper({ count, onDec, onInc, variant = '', name }) {
  return (
    <div className={`stepper${variant ? ` ${variant}` : ''}`}>
      <button onClick={onDec} disabled={count === 0} aria-label={`Remove one ${variant || 'normal'} copy of ${name}`}><Minus /></button>
      <span className="val">{count}</span>
      <button onClick={onInc} aria-label={`Add one ${variant || 'normal'} copy of ${name}`}><Plus /></button>
    </div>
  );
}

function TagBtn({ label, title, active, variant, onClick }) {
  return (
    <button
      className={`tag-btn${active ? ` active ${variant}` : ''}`}
      onClick={onClick}
      title={title}
      aria-pressed={active}
    >{label}</button>
  );
}

const isOwned = (count, foilCount) => count + foilCount > 0;

// Copy controls for one printing: "Have it" for cards you need one of, steppers
// for the rest. Used by the tile's panel and the card window's printings list.
export function CopyControls({ card, count, foilCount, onAdjust, onAdjustFoil }) {
  const alwaysFoil = isAlwaysFoil(card);
  const battlefield = isBattlefield(card);
  if (isSingleton(card) && !isPromo(card)) {
    return (
      <div className="card-row">
        <label className="singleton-check">
          <input type="checkbox" checked={count > 0} onChange={(e) => onAdjust(card.id, e.target.checked ? 1 : -count)} />
          <span>Have it</span>
        </label>
        {battlefield && (
          <label className="singleton-foil-check">
            <input type="checkbox" checked={foilCount > 0} onChange={(e) => onAdjustFoil(card.id, e.target.checked ? 1 : -foilCount)} />
            <span className="foil-lbl">Foil</span>
          </label>
        )}
      </div>
    );
  }
  return (
    <div className="card-row counter-row">
      {(!alwaysFoil || count > 0) && (
        <Stepper name={card.name} count={count} onDec={() => onAdjust(card.id, -1)} onInc={() => onAdjust(card.id, 1)} />
      )}
      <Stepper name={card.name} count={foilCount} onDec={() => onAdjustFoil(card.id, -1)} onInc={() => onAdjustFoil(card.id, 1)} variant="foil" />
    </div>
  );
}

export default function CardItem({
  card, count, foilCount, price, promos = [], isAlt = false, showSet = true,
  pricesLoading, onAdjust, onAdjustFoil, onOpenModal,
  lookingFor = {}, upForTrade = {}, onToggleLF, onToggleUFT, onConsign
}) {
  // The controls show while the mouse is over the tile, or after pressing its
  // + button (touch and keyboard) until you press elsewhere.
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const cellRef = useRef(null);
  useEffect(() => {
    if (!pinned) return;
    const onDown = (e) => { if (!cellRef.current?.contains(e.target)) setPinned(false); };
    const onKey = (e) => { if (e.key === 'Escape') setPinned(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pinned]);
  const open = hover || pinned;

  const alwaysFoil = isAlwaysFoil(card);
  const singleton = isSingleton(card);
  const battlefield = isBattlefield(card);
  const target = playsetTarget(card);
  // Inside one set its name goes without saying; the variant (Alternate Art…) doesn't.
  const label = showSet ? printingLabel(card) : printingLabel(card).split(' · ').slice(1).join(' · ');

  const effectiveCount = alwaysFoil ? foilCount : count + foilCount;
  // A complete foil playset on a card that also has a non-foil printing —
  // always-foil cards already surface their foils as the main playset.
  const foilPlayset = !alwaysFoil && !singleton && foilCount >= target;

  let status;
  let statusText;
  if (singleton) {
    const have = count > 0 || ((battlefield || isPromo(card)) && foilCount > 0);
    status = have ? 'playset' : 'missing';
    statusText = have ? 'Owned' : 'Missing';
  } else if (effectiveCount >= target) {
    status = 'playset';
    statusText = `Playset${effectiveCount > target ? ` +${effectiveCount - target}` : ''}`;
  } else if (effectiveCount > 0) {
    status = 'incomplete';
    statusText = `${effectiveCount}/${target}`;
  } else {
    status = 'missing';
    statusText = 'Missing';
  }

  const filled = Math.min(3, Math.ceil((effectiveCount / target) * Math.min(3, target))); // of the three pips
  const imgSrc = card.media?.image_url ?? null;
  const normalPrice = price?.normal?.market;
  const foilPriceVal = price?.foil?.market;
  const promosOwned = promos.filter((p) => isOwned(p.count, p.foilCount)).length;

  return (
    <article
      ref={cellRef}
      className={`card-cell s-${status}${isAlt ? ' is-alt' : ''}`}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHover(true); }}
      onPointerLeave={() => setHover(false)}
    >
      <div className="card-art-wrap">
        {/* Full card art (portrait) */}
        <button className={`card-art${isStandInArt(card) ? ' stand-in' : ''}`} onClick={() => onOpenModal?.(card)} title="View details">
          {imgSrc
            ? <CardImg
                className="card-img"
                src={imgSrc}
                w={440}
                alt={card.name}
                onError={(e) => {
                  // Signed CDN URLs expire; fall back to the TCGplayer scan once.
                  const fb = card.media?.fallback_image_url;
                  if (fb && e.currentTarget.src !== fb) e.currentTarget.src = fb;
                }}
              />
            : <span className="card-art-placeholder">{card.name}</span>
          }
          {isStandInArt(card) && <span className="stand-in-badge">No photo yet, regular art shown</span>}
          {singleton && <span className="singleton-marker">×1</span>}
          {foilPlayset && (
            <span className="foil-playset-marker" title={`Foil playset complete (${foilCount} foils)`}>
              Foil {foilCount > target ? `${target}+` : target}
            </span>
          )}
        </button>

        {open && (
          <div className="card-panel" role="group" aria-label={`Copies of ${card.name}`}
            onClick={(e) => { if (e.target === e.currentTarget) onOpenModal?.(card); }}>
            <CopyControls card={card} count={count} foilCount={foilCount} onAdjust={onAdjust} onAdjustFoil={onAdjustFoil} />
            <div className="card-trade-row">
              <TagBtn label="LF" title="Looking for" active={!!lookingFor[card.id]} variant="lf" onClick={() => onToggleLF?.(card.id)} />
              <TagBtn label="UFT" title="Up for trade" active={!!upForTrade[card.id]} variant="uft" onClick={() => onToggleUFT?.(card.id)} />
              {onConsign && <MerchantBtn count={count} foilCount={foilCount} onConsign={(foil) => onConsign(card.id, foil)} />}
            </div>
            {promos.map(({ card: promo, count: pc, foilCount: pfc, price: pp }) => {
              const promoPrice = pp?.foil?.market ?? pp?.normal?.market;
              return (
                <div key={promo.id} className="panel-promo">
                  <button className="panel-promo-name" onClick={() => onOpenModal?.(promo)} title={`${promo.name}, ${printingLabel(promo)}: view details`}>
                    <span>{printingLabel(promo)}</span>
                    {promoPrice != null && <b>{fmt(promoPrice)}</b>}
                  </button>
                  <div className="card-row promo-row">
                    <CopyControls card={promo} count={pc} foilCount={pfc} onAdjust={onAdjust} onAdjustFoil={onAdjustFoil} />
                    <TagBtn label="LF" title="Looking for" active={!!lookingFor[promo.id]} variant="lf" onClick={() => onToggleLF?.(promo.id)} />
                    <TagBtn label="UFT" title="Up for trade" active={!!upForTrade[promo.id]} variant="uft" onClick={() => onToggleUFT?.(promo.id)} />
                    {onConsign && <MerchantBtn compact count={pc} foilCount={pfc} onConsign={(foil) => onConsign(promo.id, foil)} />}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="card-body">
        <div className="card-head">
          <div className="card-title" title={card.name}>{card.name}</div>
          <button
            className="card-add" onClick={() => setPinned((p) => !p)} aria-expanded={open}
            aria-label={pinned ? `Close copies of ${card.name}` : `Change copies of ${card.name}`}
            title={pinned ? 'Close' : 'Change copies'}
          >{pinned ? <Close /> : <Plus />}</button>
        </div>
        <div className="card-meta">
          <span className="num" title={label || undefined}>#{card.collector_label ?? card.collector_number}{label && ` · ${label}`}</span>
          {!pricesLoading && (
            <>
              {alwaysFoil
                ? <span className="price"><span className="meta-foil-sym">Foil</span>{foilPriceVal ? fmt(foilPriceVal) : '—'}</span>
                : normalPrice && <span className="price">{fmt(normalPrice)}</span>
              }
              {!alwaysFoil && foilPriceVal && !price?.foilOnly && (
                <span className="price foil-price"><span className="meta-foil-sym">Foil</span>{fmt(foilPriceVal)}</span>
              )}
            </>
          )}
        </div>

        <div className="card-foot">
          <span className={`status-chip tone-${status}`}>
            <span className="pips" aria-hidden="true">
              {Array.from({ length: Math.min(3, target) }, (_, i) => <i key={i} className={i < (singleton ? (status === 'playset' ? 1 : 0) : filled) ? 'on' : ''} />)}
            </span>
            {statusText}
          </span>
          {!alwaysFoil && !singleton && foilCount > 0 && <span className="card-foils">{foilCount} foil</span>}
          {promos.length > 0 && (
            <span className={`card-promos${promosOwned ? ' owned' : ''}`} title={`You own ${promosOwned} of ${promos.length} promo printings`}>
              {promosOwned}/{promos.length} promo{promos.length === 1 ? '' : 's'}
            </span>
          )}
          {lookingFor[card.id] && <span className="card-flag lf" title="Looking for">LF</span>}
          {upForTrade[card.id] && <span className="card-flag uft" title="Up for trade">UFT</span>}
        </div>
      </div>
    </article>
  );
}
