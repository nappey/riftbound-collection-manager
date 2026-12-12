import { useRef, useState } from 'react';
import CardItem from './CardItem';
import { printingLabel, SETS } from '../games/riftboundRules';

// Each rune printing is labelled by riftboundRules.printingLabel: the set, plus
// Showcase / Promo / Nexus Night and the printing letter where a set has
// several ("Unleashed · Promo C").

// Release order for a rune's printings: Origins, its Nexus Night promos, then
// later sets; sets the app doesn't know (bundles) go last.
const SET_ORDER = ['OGN', 'OPP', ...SETS.map(s => s.id).filter(id => id !== 'OGN' && id !== 'OPP')];
function printingRank(card) {
  const i = SET_ORDER.indexOf(card.set?.set_id);
  const letter = (String(card.collector_label ?? card.riftbound_id ?? '').match(/\d([a-z])(?:\/|-|$)/i)?.[1] ?? '').toLowerCase();
  return (i === -1 ? 99 : i) * 10 + (letter ? letter.charCodeAt(0) - 96 : 0);
}

// Base rune name with any "(Alternate Art)" suffix stripped, so all printings
// of e.g. "Fury Rune" group together regardless of set or art.
function baseRuneName(card) {
  return (card.metadata?.clean_name ?? card.name)
    .toLowerCase()
    .replace(/\s*alternate\s*art\s*/gi, '')
    .replace(/\s*\(alternate art\)\s*/gi, '')
    .trim();
}

function groupRunes(cards) {
  const byBase = {};
  for (const c of cards) {
    const key = baseRuneName(c);
    (byBase[key] = byBase[key] || []).push(c);
  }
  return Object.values(byBase)
    .map((group) => {
      group.sort((a, b) => printingRank(a) - printingRank(b) || a.id.localeCompare(b.id));
      const name = group[0].name.replace(/\s*\(Alternate Art\)\s*/i, '').trim();
      return { name, cards: group };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export default function RuneBox({
  allRuneCards, collection, foilCollection, prices, pricesLoading,
  onAdjust, onAdjustFoil, onOpenModal, lookingFor = {}, upForTrade = {}, onToggleLF, onToggleUFT, onConsign,
  onUploadArt, onRemoveArt,
}) {
  // One hidden file input serves every card; `target` is the card it's for.
  const fileRef = useRef(null);
  const target = useRef(null);
  const [busy, setBusy] = useState(null);   // card id being saved
  const [error, setError] = useState('');
  if (!allRuneCards.length) return null;

  function pickArt(card) {
    target.current = card;
    setError('');
    fileRef.current?.click();
  }
  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    const card = target.current;
    if (!file || !card) return;
    setBusy(card.id);
    try { await onUploadArt(card, file); }
    catch (err) { setError(err?.message ?? String(err)); }
    finally { setBusy(null); }
  }
  const missingArt = allRuneCards.filter(c => !c.media?.image_url).length;

  const groups = groupRunes(allRuneCards);

  const ownedCount = allRuneCards.filter(c => (collection[c.id] ?? 0) > 0 || (foilCollection[c.id] ?? 0) > 0).length;
  const setValue = !pricesLoading ? allRuneCards.reduce((sum, card) => {
    const p = prices[card.tcgplayer_id] ?? {};
    return sum + (collection[card.id] ?? 0) * (p.normal?.market ?? 0)
               + (foilCollection[card.id] ?? 0) * (p.foil?.market ?? p.normal?.market ?? 0);
  }, 0) : null;

  return (
    <div className="rune-box">
      <div className="rune-box-header">
        <h2 className="rune-box-title">Rune Box</h2>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-3)' }}>
          {ownedCount} / {allRuneCards.length} arts
          {setValue != null && setValue > 0 && <> · ${setValue.toFixed(2)}</>}
          {onUploadArt && missingArt > 0 && <> · {missingArt} without art</>}
        </span>
      </div>
      {onUploadArt && (
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFile} />
      )}
      {error && <div className="rune-art-error" role="alert">{error}</div>}
      <div className="rune-box-body">
        {groups.map(({ name, cards }) => {
          const owned = cards.filter(c => (collection[c.id] ?? 0) + (foilCollection[c.id] ?? 0) > 0).length;
          return (
            <div key={name} className="rune-group">
              <div className="rune-group-head">
                <span className="rune-group-name">{name}</span>
                <span className="rune-group-meta">{owned}/{cards.length} arts</span>
              </div>
              <div className="card-grid">
                {cards.map(card => (
                  <div key={card.id} className="rune-cell">
                  <CardItem
                    card={card}
                    printingLabel={printingLabel(card)}
                    count={collection[card.id] ?? 0}
                    foilCount={foilCollection[card.id] ?? 0}
                    price={prices[card.tcgplayer_id] ?? null}
                    pricesLoading={pricesLoading}
                    onAdjust={onAdjust}
                    onAdjustFoil={onAdjustFoil}
                    onOpenModal={onOpenModal}
                    lookingFor={lookingFor}
                    upForTrade={upForTrade}
                    onToggleLF={onToggleLF}
                    onToggleUFT={onToggleUFT}
                    onConsign={onConsign}
                  />
                  {onUploadArt && !card.media?.image_url && (
                    <button className="rune-art-upload" onClick={() => pickArt(card)} disabled={busy === card.id}>
                      <span className="rune-art-upload-icon" aria-hidden="true">＋</span>
                      {busy === card.id ? 'Saving…' : 'Upload art'}
                      <small>No image for this printing</small>
                    </button>
                  )}
                  {onUploadArt && card._customArt && (
                    <span className="rune-art-custom">
                      <span>Custom art</span>
                      <button onClick={() => pickArt(card)} title="Replace your art" aria-label="Replace your art">✎</button>
                      <button onClick={() => onRemoveArt?.(card)} title="Remove your art" aria-label="Remove your art">✕</button>
                    </span>
                  )}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
