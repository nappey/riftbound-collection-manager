import { useEffect, useRef, useState } from 'react';
import { useGame } from '../games/GameContext';
import { isStandInArt, printingLabel } from '../utils/printings';
import PriceTrend from './PriceTrend';
import './modals.css';

export default function CardModal({ card, price, pricesLoading, onClose, onStartDeck, friendOwners = [], onUploadArt, onRemoveArt, onPrev, onNext, position, children }) {
  const game = useGame();
  const fileRef = useRef(null);
  const [artBusy, setArtBusy] = useState(false);
  const [artError, setArtError] = useState('');
  const RARITY_CLASS = game.rarityClass;
  const { Component: CardText, split } = game.text;
  useEffect(() => {
    if (!card) return;
    function onKey(e) {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') onPrev?.();
      else if (e.key === 'ArrowRight') onNext?.();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [card, onClose, onPrev, onNext]);

  if (!card) return null;

  // Cards with no image — rune printings and promos TCGplayer has no photo of
  // — or with art you added take your own artwork.
  const canSetArt = !!onUploadArt && (!card.media?.image_url || isStandInArt(card) || card._customArt);
  async function onArtFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setArtBusy(true);
    setArtError('');
    try { await onUploadArt(card, file); }
    catch (err) { setArtError(err?.message ?? String(err)); }
    finally { setArtBusy(false); }
  }

  const imgSrc = card.media?.image_url ?? null;
  const rarity = (card.classification?.rarity ?? '').toLowerCase();
  const isLegend = card.classification?.type === 'Legend';
  const type = [card.classification?.supertype, card.classification?.type].filter(Boolean).join(' ');
  const domains = card.classification?.domain ?? [];
  const attrs = card.attributes ?? {};
  const textParagraphs = split(card.text?.plain ?? '');
  const flavour = (card.text?.flavour ?? '').trim().replace(/^["“]+|["”]+$/g, ''); // the window adds its own quotes
  const normalPrice = price?.normal?.market;
  const foilPrice = price?.foil?.market;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="card-modal" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">✕</button>

        {/* Left — image */}
        <div className="modal-img-col">
          {imgSrc
            ? <img src={imgSrc} alt={card.name} />
            : <div className="modal-img-placeholder">[{type} · {card.code ?? card.id?.toUpperCase()}]</div>
          }
          {position && (
            <div className="modal-nav">
              <button onClick={onPrev} disabled={!onPrev} aria-label="Previous card" title="Previous (←)">‹</button>
              <span>{position}</span>
              <button onClick={onNext} disabled={!onNext} aria-label="Next card" title="Next (→)">›</button>
            </div>
          )}
        </div>

        {/* Right — details */}
        <div className="modal-body">
          <div className="modal-head">
            <h2>
              {card.name}
              {RARITY_CLASS[rarity] && (
                <span className={`rarity-tag ${RARITY_CLASS[rarity]}`}>{card.classification?.rarity}</span>
              )}
            </h2>
            <div className="modal-tags">
              {type && <span className="modal-tag-pill">{type}</span>}
              {domains.map(d => (
                <span key={d} className="modal-tag-pill" style={{color: `var(--d-${d.toLowerCase()})`}}>{d}</span>
              ))}
              <span className="modal-tag-pill" style={{color: 'var(--text-3)'}}>
                {printingLabel(card)} #{card.collector_label ?? String(card.collector_number ?? '').padStart(3, '0')}
              </span>
            </div>
          </div>

          {children && <div className="modal-actions">{children}</div>}

          {isLegend && onStartDeck && (
            <button className="btn primary modal-start-deck" onClick={() => onStartDeck(card)}>
              + Start a new deck with this Legend
            </button>
          )}

          {canSetArt && (
            <div className="modal-art-actions">
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={onArtFile} />
              <button className="btn primary" onClick={() => fileRef.current?.click()} disabled={artBusy}>
                {artBusy ? 'Saving…' : card._customArt ? 'Replace your art' : 'Upload your own art'}
              </button>
              {card._customArt && (
                <button className="btn ghost danger" onClick={() => onRemoveArt?.(card)} disabled={artBusy}>Remove your art</button>
              )}
              <span className="modal-art-note">
                {card._customArt ? 'Saved on this device.' : isStandInArt(card)
                  ? 'There’s no photo of this printing yet, so the regular card is shown. Add your own and it shows everywhere, exports included.'
                  : 'There’s no image for this printing yet. Add one and it shows everywhere, exports included.'}
              </span>
              {artError && <span className="modal-art-error" role="alert">{artError}</span>}
            </div>
          )}

          <div className="modal-stats">
            {game.attributes.map(({ key, label }) => attrs[key] != null && (
              <div key={key} className="modal-stat">
                <span className="m-lbl">{label}</span>
                <span className="m-val">{attrs[key]}</span>
              </div>
            ))}
            {!pricesLoading && normalPrice && (
              <div className="modal-stat">
                <span className="m-lbl">Price</span>
                <span className="m-val" style={{color: 'var(--ok)'}}>${normalPrice.toFixed(2)}</span>
              </div>
            )}
            {!pricesLoading && foilPrice && !price?.foilOnly && (
              <div className="modal-stat">
                <span className="m-lbl">Foil</span>
                <span className="m-val" style={{color: 'var(--warn)'}}>${foilPrice.toFixed(2)}</span>
              </div>
            )}
          </div>

          <PriceTrend key={card.id} card={card} />

          {textParagraphs.length > 0 && (
            <div className="modal-text-area">
              {textParagraphs.map((chunk, i) => (
                <p key={i}><CardText text={chunk} /></p>
              ))}
            </div>
          )}

          {flavour && <p className="modal-flavour">"{flavour}"</p>}

          {friendOwners.length > 0 && (
            <div className="modal-friends">
              <span className="modal-friends-label">Friends who own this</span>
              {friendOwners.map((f) => (
                <span key={f.id} className="modal-tag-pill">
                  {f.name} ×{f.normal + f.foil}{f.foil ? ` (${f.foil} foil)` : ''}
                </span>
              ))}
            </div>
          )}

          {card.media?.artist && (
            <div className="modal-footer-info">
              <span>Art: {card.media.artist}</span>
              {card.tags?.slice(0, 4).map(t => (
                <span key={t} className="modal-tag-pill">{t}</span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
