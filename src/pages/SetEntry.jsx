import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { isAlwaysFoil, isSingleton, isBattlefield, playsetTarget } from '../utils/playset';
import { printingKey, printingLabel } from '../utils/printings';
import { baseIdOf } from '../utils/cardGroups';
import { useGame } from '../games/GameContext';
import { entryProgressKey, ENTRY_VIEW_KEY } from '../games/storage';
import './setEntry.css';
import { usePlace } from '../hooks/usePlace';

const Sparkle = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M12 3l1.5 5L18 9.5 13.5 11 12 16l-1.5-5L6 9.5 10.5 8z"/>
  </svg>
);
const ArrowRight = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M5 12h14M13 5l7 7-7 7"/>
  </svg>
);
const ArrowLeft = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M19 12H5M11 5l-7 7 7 7"/>
  </svg>
);
const Check = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>
);

// Sentinel set id for "All Sets" — step through every real set's cards for a
// domain in one pass instead of one set at a time, for a mixed/unsorted pile.
const ALL_SETS = '__all__';

// Sentinel domain for cards with more than one domain. A physical pile is
// sorted with dual-domain cards kept apart, so they get their own slice instead
// of showing up in each of their domains' passes.
const MULTI = '__multi__';

const cardDomains = (c) => c.classification?.domain ?? [];

function inDomain(c, domain) {
  const ds = cardDomains(c);
  return domain === MULTI ? ds.length > 1 : ds.length === 1 && ds[0] === domain;
}

const domainLabel = (d) => (d === MULTI ? 'Multi-domain' : d);

// Value for a dot's `--c`: the domain's color, or a wheel of every domain for MULTI.
function domainColor(d, factionValues) {
  if (d !== MULTI) return `var(--d-${d.toLowerCase()})`;
  const stops = factionValues.map(v => `var(--d-${v.toLowerCase()})`);
  return `conic-gradient(${[...stops, stops[0]].join(', ')})`;
}

function sortByEnergy(cards) {
  return [...cards].sort((a, b) => {
    const ea = a.attributes?.energy;
    const eb = b.attributes?.energy;
    if (ea == null && eb == null) return a.collector_number - b.collector_number;
    if (ea == null) return 1;
    if (eb == null) return -1;
    if (ea !== eb) return ea - eb;
    return a.collector_number - b.collector_number;
  });
}

// ── The cards of one set + domain ──────────────────────────────

const inSetOf = (c, setId, game) => (setId === ALL_SETS ? !game.promoFoldSets.has(c.set?.set_id) : c.set?.set_id === setId);

// Alternate Arts aren't steps of their own — they're asked about on their
// base card's step, like promo variants.
const sliceOf = (allCards, setId, domain, game) => allCards.filter(c =>
  inSetOf(c, setId, game) &&
  c.classification?.type !== 'Rune' &&
  inDomain(c, domain) &&
  !c.metadata?.alternate_art
);

function sessionFor(allCards, { setId, domain }, game) {
  const cards = sortByEnergy(sliceOf(allCards, setId, domain, game));
  return cards.length ? { cards, setId, domain, key: `${setId}:${domain}` } : null;
}

// ── Config screen ──────────────────────────────────────────────

function ConfigScreen({ allCards, view, onViewChange, onStart }) {
  const game = useGame();
  const SET_LABELS = game.setLabels;
  const factionLabel = game.faction.label;
  const [selectedSet, setSelectedSet] = usePlace('entry-set', '');
  const [selectedDomain, setSelectedDomain] = usePlace('entry-domain', '');

  const sets = useMemo(() => {
    const seen = new Set();
    for (const c of allCards) {
      // Folded promo sets are asked about on their base card, not as a set.
      if (c.set?.set_id && c.classification?.type !== 'Rune' && !game.promoFoldSets.has(c.set.set_id)) seen.add(c.set.set_id);
    }
    const order = game.setOrder;
    return [...seen].sort((a, b) => {
      const ia = order.indexOf(a), ib = order.indexOf(b);
      return (ia === -1 ? order.length : ia) - (ib === -1 ? order.length : ib) || a.localeCompare(b);
    });
  }, [allCards, game]);

  const inSet = useCallback(
    (c) => inSetOf(c, selectedSet, game),
    [selectedSet, game]
  );

  const domains = useMemo(() => {
    if (!selectedSet) return [];
    const seen = new Set();
    let multi = false;
    for (const c of allCards) {
      if (!inSet(c) || c.classification?.type === 'Rune') continue;
      const ds = cardDomains(c);
      if (ds.length > 1) multi = true;
      else if (ds.length === 1) seen.add(ds[0]);
    }
    const out = [...seen].sort();
    return multi ? [...out, MULTI] : out;
  }, [allCards, selectedSet, inSet]);

  const cardCount = useMemo(
    () => (selectedSet && selectedDomain ? sliceOf(allCards, selectedSet, selectedDomain, game).length : 0),
    [allCards, selectedSet, selectedDomain, game]
  );

  function handleStart() {
    if (!selectedSet || !selectedDomain) return;
    onStart(selectedSet, selectedDomain);
  }

  return (
    <div className="se-config">
      <div className="se-config-head">
        <h1>Set Entry</h1>
        <p>Step through cards one set &amp; {factionLabel.toLowerCase()} at a time, by keyboard or by tapping.</p>
      </div>
      <div className="se-config-form">
        <div className="se-config-field">
          <label>Set</label>
          <div className="chip-list">
            <button
              className={`chip chip-all${selectedSet === ALL_SETS ? ' active' : ''}`}
              title="Step through every set's cards together, grouped only by domain and cost — handy for a mixed/unsorted pile"
              onClick={() => { setSelectedSet(ALL_SETS); setSelectedDomain(''); }}
            ><Sparkle /> All sets (mixed)</button>
            {sets.map(s => (
              <button
                key={s}
                className={`chip${selectedSet === s ? ' active' : ''}`}
                onClick={() => { setSelectedSet(s); setSelectedDomain(''); }}
              >{SET_LABELS[s] ?? s}</button>
            ))}
          </div>
        </div>
        {selectedSet && <div className="se-config-field">
          <label>
            {factionLabel}
          </label>
          <div className="chip-list">
            {domains.map(d => (
              <button
                key={d}
                className={`chip${selectedDomain === d ? ' active' : ''}`}
                onClick={() => setSelectedDomain(d)}
              >
                <span className="chip-dot" style={{'--c': domainColor(d, game.faction.values)}}></span>
                {domainLabel(d)}
              </button>
            ))}
          </div>
        </div>}
        <div className="se-config-summary">
          <span>
            {cardCount > 0 ? `${cardCount} cards to go through` : selectedSet ? `Choose a ${factionLabel.toLowerCase()}` : 'Choose a set to start'}
          </span>
          <div className="seg se-view-toggle" title="Step through one card at a time, or tap cards in a grid">
            <button className={view === 'step' ? 'active' : ''} onClick={() => onViewChange('step')}>Step</button>
            <button className={view === 'grid' ? 'active' : ''} onClick={() => onViewChange('grid')}>Grid</button>
          </div>
          <button
            className="btn primary"
            onClick={handleStart}
            disabled={!selectedSet || !selectedDomain}
          >
            Start <ArrowRight />
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Card entry screen ──────────────────────────────────────────

function CardEntryScreen({
  cards, setLabel, domain, collection, foilCollection, onAdjust, onAdjustFoil, onDone,
  promosByCard, altArtsByKey = {}, initialIndex = 0, onIndexChange, showCardSet = false,
}) {
  const game = useGame();
  const SET_LABELS = game.setLabels;
  const RARITY_CLASS = game.rarityClass;
  const [index, setIndexRaw] = useState(Math.min(initialIndex, cards.length - 1));
  // Report the current position upward so leaving mid-domain (e.g. to pick a
  // different domain in "All sets") and coming back resumes where we left off.
  function setIndex(updater) {
    setIndexRaw(i => {
      const next = typeof updater === 'function' ? updater(i) : updater;
      onIndexChange?.(next);
      return next;
    });
  }

  const card        = cards[index];
  const alwaysFoil  = isAlwaysFoil(card);
  const singleton   = isSingleton(card);
  const battlefield = isBattlefield(card);
  const count       = collection[card.id] ?? 0;
  const foilCount   = foilCollection[card.id] ?? 0;
  const combined    = alwaysFoil ? foilCount : count + foilCount;

  // Alt Arts belong on the base card's step, not on its Overnumbered /
  // Signature / Special Art step.
  const isPremium = card.metadata?.overnumbered || card.metadata?.signature || card.metadata?.special_art;
  const cardAlts = isPremium ? [] : [
    ...(altArtsByKey[card.id] ?? []),
    ...(altArtsByKey[`${card.set?.set_id}|${printingKey(card)}`] ?? []),
  ];
  const cardPromos = [
    ...cardAlts.map(p => ({ p, label: printingLabel(p) })),
    ...(promosByCard?.get(card.id) ?? []).map(p => ({ p, label: printingLabel(p) })),
  ].map(({ p, label }) => ({
    card: p,
    label,
    alwaysFoil: isAlwaysFoil(p),
    count: collection[p.id] ?? 0,
    foilCount: foilCollection[p.id] ?? 0,
  }));

  const rarity = (card.classification?.rarity ?? '').toLowerCase();
  const type = [card.classification?.supertype, card.classification?.type].filter(Boolean).join(' ');
  const imgSrc = card.media?.image_url ?? null;

  function setCount(n) {
    const delta = n - count;
    if (delta !== 0) onAdjust(card.id, delta);
  }
  function setFoilCount(n) {
    const delta = n - foilCount;
    if (delta !== 0) onAdjustFoil(card.id, delta);
  }

  const next = () => setIndex(i => Math.min(cards.length - 1, i + 1));
  const prev = () => setIndex(i => Math.max(0, i - 1));

  // Effect event: always sees the current card/counts, so the listener is
  // registered once instead of re-binding on every count change.
  const onKeyDown = useEffectEvent((e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowRight' || e.key === 'Enter') next();
    else if (e.key === 'ArrowLeft') prev();
    else if (e.key === 'y' || e.key === 'Y') {
      if (singleton) setCount(1);
      else setCount(Math.max(3, count));
    }
    else if (e.key === 'n' || e.key === 'N') { setCount(0); setFoilCount(0); }
    else if (e.key >= '0' && e.key <= '9') setCount(parseInt(e.key));
    else if (e.key === 'f' || e.key === 'F') setFoilCount(Math.min(3, foilCount + 1));
  });

  useEffect(() => {
    const handler = (e) => onKeyDown(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const psBadge = combined >= 3
    ? `Playset${combined > 3 ? ` +${combined - 3}` : ''}`
    : combined > 0 ? `${combined}/3` : null;
  const foilBadge = !alwaysFoil && foilCount > 0
    ? foilCount >= 3 ? `Foil playset${foilCount > 3 ? ` +${foilCount - 3}` : ''}` : `${foilCount}/3 foil`
    : null;

  return (
    <div className="entry-wrap">
      {/* Left: card image */}
      <div className="entry-card">
        <div className="entry-art-wrap">
          {imgSrc
            ? <img src={imgSrc} alt={card.name} />
            : <div className="entry-art-placeholder">[{type} · {card.id?.toUpperCase()}]</div>
          }
        </div>
        <div className="entry-meta-row">
          <span style={{fontVariantNumeric: 'tabular-nums', color: 'var(--text-3)', fontSize: 11}}>{card.code ?? card.id?.toUpperCase()}</span>
          {showCardSet && (
            <span style={{color: 'var(--accent)', fontSize: 12}}>{SET_LABELS[card.set?.set_id] ?? card.set?.set_id}</span>
          )}
          {cardDomains(card).map(d => (
            <span key={d} style={{color: `var(--d-${d.toLowerCase()})`, fontSize: 12}}>{d}</span>
          ))}
        </div>
      </div>

      {/* Right: detail */}
      <div className="entry-detail">
        <div className="entry-progress-row">
          <button className="btn ghost" style={{fontSize: 11}} onClick={onDone}>
            <ArrowLeft /> Back
          </button>
          <span className="se-pill set-pill">{setLabel}</span>
          <span className="se-pill">
            <span className="dot" style={{'--c': domainColor(domain, game.faction.values)}}></span>
            {domainLabel(domain)}
          </span>
          <div className="entry-progress-bar" style={{flex: 1}}>
            <div className="fill" style={{width: `${((index + 1) / cards.length) * 100}%`}}></div>
          </div>
          <span className="entry-pos">{index + 1} / {cards.length}</span>
        </div>

        <div className="entry-head">
          <h1 className="entry-title">
            {card.name}
            {RARITY_CLASS[rarity] && (
              <span className={`rarity-tag ${RARITY_CLASS[rarity]}`}>{card.classification?.rarity}</span>
            )}
            {alwaysFoil && (
              <span className="foil-only-tag"><Sparkle /> Foil only</span>
            )}
          </h1>
          <div className="se-stat-tiles">
            {game.attributes.map(({ key, label }) => card.attributes?.[key] != null && (
              <div key={key} className="se-stat-tile">
                <span className="se-lbl">{label}</span>
                <span className="se-val">{card.attributes[key]}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Singleton (Legend / Battlefield) */}
        {singleton && (
          <div className="entry-question">
            <div className="q-head">
              <div className="q-label">Have it?</div>
              <div className={`yn${battlefield ? ' three' : ''}`}>
                <button
                  className={`no${count === 0 && foilCount === 0 ? ' active' : ''}`}
                  onClick={() => { setCount(0); setFoilCount(0); }}
                >No</button>
                <button
                  className={`yes${count > 0 ? ' active' : ''}`}
                  onClick={() => setCount(count > 0 ? 0 : 1)}
                >Normal</button>
                {battlefield && (
                  <button
                    className={`yes${foilCount > 0 ? ' active' : ''}`}
                    onClick={() => setFoilCount(foilCount > 0 ? 0 : 1)}
                  ><Sparkle /> Foil</button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Normal counter */}
        {!singleton && !alwaysFoil && (
          <div className="entry-question">
            <div className="q-head">
              <div className="q-label">
                Playset? <span className="q-sub">(×3)</span>
              </div>
              <div className="yn">
                <button className={`no${count === 0 ? ' active' : ''}`} onClick={() => setCount(0)}>
                  No <span className="key">N</span>
                </button>
                <button className={`yes${combined >= 3 ? ' active' : ''}`} onClick={() => setCount(Math.max(0, 3 - foilCount))}>
                  Yes <span className="key">Y</span>
                </button>
              </div>
            </div>
            <div className="se-partial-row">
              <span className="se-partial-label">Have:</span>
              <div className="stepper-big">
                <button onClick={() => setCount(Math.max(0, count - 1))} disabled={count === 0}>−</button>
                <span className="val">{count}</span>
                <button onClick={() => setCount(count + 1)}>+</button>
              </div>
              {psBadge && <span className="se-ps-badge">{psBadge}</span>}
            </div>
          </div>
        )}

        {/* Foil counter */}
        {!singleton && (
          <div className="entry-question foil-q">
            <div className="q-head">
              <div className="q-label">
                <Sparkle /> {alwaysFoil ? `Playset? (×3)` : 'Foils?'}
              </div>
              {alwaysFoil && (
                <div className="yn">
                  <button className={`no${foilCount === 0 ? ' active' : ''}`} onClick={() => setFoilCount(0)}>No</button>
                  <button className={`yes${foilCount >= 3 ? ' active' : ''}`} onClick={() => setFoilCount(3)}>
                    Yes <span className="key">F</span>
                  </button>
                </div>
              )}
            </div>
            <div className="se-partial-row">
              <span className="se-partial-label">{alwaysFoil ? 'Have:' : <Sparkle />}</span>
              <div className="stepper-big foil">
                <button onClick={() => setFoilCount(Math.max(0, foilCount - 1))} disabled={foilCount === 0}>−</button>
                <span className="val">{foilCount}</span>
                <button onClick={() => setFoilCount(foilCount + 1)}>+</button>
              </div>
              {(alwaysFoil ? psBadge : foilBadge) && (
                <span className="se-ps-badge foil">{alwaysFoil ? psBadge : foilBadge}</span>
              )}
            </div>
          </div>
        )}

        {/* Promo variants */}
        {cardPromos.map(({ card: p, label, alwaysFoil: pFoil, count: pCount, foilCount: pFoilCount }) => {
          const pCombined = pFoil ? pFoilCount : pCount + pFoilCount;
          function setPC(n) { const d = n - pCount; if (d) onAdjust(p.id, d); }
          function setPFC(n) { const d = n - pFoilCount; if (d) onAdjustFoil(p.id, d); }
          return (
            <div key={p.id} className="entry-question promo-q">
              <div className="q-head">
                <div className="q-label promo-label">{label}{pFoil ? <> <Sparkle /></> : ''}</div>
                <div className="yn">
                  <button className={`no${pCombined === 0 ? ' active' : ''}`} onClick={() => { setPC(0); setPFC(0); }}>No</button>
                  <button className={`yes${pCombined >= 3 ? ' active' : ''}`} onClick={() => pFoil ? setPFC(3) : setPC(Math.max(0, 3 - pFoilCount))}>Yes</button>
                </div>
              </div>
              <div className="se-partial-row">
                <span className="se-partial-label">Have:</span>
                <div className={`stepper-big${pFoil ? ' foil' : ''}`}>
                  <button onClick={() => pFoil ? setPFC(Math.max(0, pFoilCount - 1)) : setPC(Math.max(0, pCount - 1))} disabled={pFoil ? pFoilCount === 0 : pCount === 0}>−</button>
                  <span className="val">{pFoil ? pFoilCount : pCount}</span>
                  <button onClick={() => pFoil ? setPFC(pFoilCount + 1) : setPC(pCount + 1)}>+</button>
                </div>
                {!pFoil && (
                  <>
                    <span className="se-partial-label" style={{marginLeft: 4}}><Sparkle /></span>
                    <div className="stepper-big foil">
                      <button onClick={() => setPFC(Math.max(0, pFoilCount - 1))} disabled={pFoilCount === 0}>−</button>
                      <span className="val">{pFoilCount}</span>
                      <button onClick={() => setPFC(pFoilCount + 1)}>+</button>
                    </div>
                  </>
                )}
              </div>
            </div>
          );
        })}

        <div className="entry-foot">
          <div className="kbd-hints">
            <span><kbd>Y</kbd>Yes</span>
            <span><kbd>N</kbd>No</span>
            <span><kbd>0</kbd>–<kbd>9</kbd>Count</span>
            <span><kbd>F</kbd>Foil+1</span>
            <span><kbd>←</kbd><kbd>→</kbd>Nav</span>
          </div>
          <div style={{display: 'flex', gap: 8}}>
            <button className="btn" onClick={prev} disabled={index === 0}><ArrowLeft /> Back</button>
            {index < cards.length - 1
              ? <button className="btn primary" onClick={next}>Next <ArrowRight /></button>
              : <button className="btn primary" onClick={onDone} style={{background: 'var(--ok)'}}>
                  <Check /> Done
                </button>
            }
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Grid entry screen ──────────────────────────────────────────

// Owned copies that count toward this card's playset (always-foil cards only
// come foiled, so their normal count doesn't apply).
function ownedCount(card, collection, foilCollection) {
  const foil = foilCollection[card.id] ?? 0;
  return isAlwaysFoil(card) ? foil : (collection[card.id] ?? 0) + foil;
}

function GridEntryScreen({ cards, setLabel, domain, collection, foilCollection, onAdjust, onAdjustFoil, onDone, showCardSet = false }) {
  const game = useGame();
  const SET_LABELS = game.setLabels;
  // Counts each card had before it was marked here, so tapping it again
  // undoes the mark instead of wiping copies that were already entered.
  const before = useRef(new Map());

  const done = cards.filter(c => ownedCount(c, collection, foilCollection) >= playsetTarget(c)).length;

  function toggle(card) {
    const count = collection[card.id] ?? 0;
    const foil = foilCollection[card.id] ?? 0;
    const target = playsetTarget(card);
    const setTo = (n, f) => {
      if (n !== count) onAdjust(card.id, n - count);
      if (f !== foil) onAdjustFoil(card.id, f - foil);
    };
    if (ownedCount(card, collection, foilCollection) >= target) {
      const prev = before.current.get(card.id) ?? { count: 0, foil: 0 };
      before.current.delete(card.id);
      setTo(prev.count, prev.foil);
    } else {
      before.current.set(card.id, { count, foil });
      if (isAlwaysFoil(card)) setTo(count, target);
      else setTo(target - foil, foil);
    }
  }

  return (
    <div className="se-grid-wrap">
      <div className="entry-progress-row">
        <button className="btn ghost" style={{fontSize: 11}} onClick={onDone}>
          <ArrowLeft /> Back
        </button>
        <span className="se-pill set-pill">{setLabel}</span>
        <span className="se-pill">
          <span className="dot" style={{'--c': domainColor(domain, game.faction.values)}}></span>
          {domainLabel(domain)}
        </span>
        <div className="entry-progress-bar" style={{flex: 1}}>
          <div className="fill" style={{width: `${(done / cards.length) * 100}%`}}></div>
        </div>
        <span className="entry-pos">{done} / {cards.length} playsets</span>
      </div>

      <p className="se-grid-hint">Tap a card to mark a playset. Tap it again to undo.</p>

      <div className="se-grid">
        {cards.map(card => {
          const owned = ownedCount(card, collection, foilCollection);
          const target = playsetTarget(card);
          const complete = owned >= target;
          const img = card.media?.image_url;
          const art = img
            ? <img src={img} alt="" loading="lazy" />
            : <div className="entry-art-placeholder">{card.name}</div>;
          return (
            <button
              key={card.id}
              className={`se-grid-card${complete ? ' flipped' : ''}`}
              onClick={() => toggle(card)}
              aria-pressed={complete}
              title={card.name}
            >
              <div className="se-flip">
                <div className="se-face se-front">{art}</div>
                <div className="se-face se-back">
                  {art}
                  <span className="se-check"><Check /></span>
                </div>
              </div>
              <div className="se-grid-meta">
                <span className="se-grid-name">{card.name}</span>
                {showCardSet && <span className="se-grid-set">{SET_LABELS[card.set?.set_id] ?? card.set?.set_id}</span>}
                {owned > 0 && (
                  <span className={`se-grid-count${complete ? ' ok' : ''}`}>
                    {complete ? `${target === 1 ? 'Have' : 'Playset'}${owned > target ? ` +${owned - target}` : ''}` : `${owned}/${target}`}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      <div className="se-grid-foot">
        <button className="btn primary" onClick={onDone} style={{background: 'var(--ok)'}}>
          <Check /> Done
        </button>
      </div>
    </div>
  );
}

// ── Page root ──────────────────────────────────────────────────

export default function SetEntry({ allCards, collection, foilCollection, onAdjust, onAdjustFoil, promosByCard }) {
  const game = useGame();
  const SET_LABELS = game.setLabels;
  // { setId, domain } being stepped through; its cards are picked when it starts.
  const [spot, setSpot] = usePlace('entry-session', null);
  const [session, setSession] = useState(() => (spot ? sessionFor(allCards, spot, game) : null));
  const start = (setId, domain) => { setSpot({ setId, domain }); setSession(sessionFor(allCards, { setId, domain }, game)); };
  const done = () => { setSpot(null); setSession(null); };
  const [view, setViewRaw] = useState(() => {
    try { return localStorage.getItem(ENTRY_VIEW_KEY) === 'grid' ? 'grid' : 'step'; } catch { return 'step'; }
  });
  const setView = (v) => {
    setViewRaw(v);
    try { localStorage.setItem(ENTRY_VIEW_KEY, v); } catch { /* storage unavailable */ }
  };
  // Alternate Art printings by the card they're an alternate of: the print
  // they were drawn from ("rad-109a-167" → id "rad-109-167"), else set + name.
  // By id first so a same-named Special Art print doesn't ask about them too.
  const altArtsByKey = useMemo(() => {
    const ids = new Set(allCards.map(c => c.id));
    const map = {};
    for (const c of allCards) {
      if (!c.metadata?.alternate_art || c.classification?.type === 'Rune') continue;
      const base = baseIdOf(c.id);
      const key = ids.has(base) && base !== c.id ? base : `${c.set?.set_id}|${printingKey(c)}`;
      (map[key] = map[key] || []).push(c);
    }
    return map;
  }, [allCards]);
  // Remembers how far into each set+domain slice we got, keyed by
  // "setId:domain" — so stepping away from a half-finished domain (to work a
  // different one, or a different set) and coming back resumes in place
  // instead of starting that slice over at card 1. Saved per game, so it also
  // survives switching tabs and restarting the app.
  const [progress, setProgress] = useState(() => {
    try { return JSON.parse(localStorage.getItem(entryProgressKey(game.id))) ?? {}; } catch { return {}; }
  });
  const saveIndex = (key, i) => setProgress(p => {
    const next = { ...p, [key]: i };
    try { localStorage.setItem(entryProgressKey(game.id), JSON.stringify(next)); } catch { /* storage full */ }
    return next;
  });

  if (!session) {
    return (
      <ConfigScreen
        allCards={allCards}
        view={view}
        onViewChange={setView}
        onStart={start}
      />
    );
  }

  const setLabel = session.setId === ALL_SETS ? 'All sets' : (SET_LABELS[session.setId] ?? session.setId);

  if (view === 'grid') {
    return (
      <GridEntryScreen
        key={session.key}
        cards={session.cards}
        setLabel={setLabel}
        showCardSet={session.setId === ALL_SETS}
        domain={session.domain}
        collection={collection}
        foilCollection={foilCollection}
        onAdjust={onAdjust}
        onAdjustFoil={onAdjustFoil}
        onDone={done}
      />
    );
  }

  return (
    <CardEntryScreen
      key={session.key}
      cards={session.cards}
      setLabel={setLabel}
      showCardSet={session.setId === ALL_SETS}
      domain={session.domain}
      collection={collection}
      foilCollection={foilCollection}
      onAdjust={onAdjust}
      onAdjustFoil={onAdjustFoil}
      onDone={done}
      promosByCard={promosByCard}
      altArtsByKey={altArtsByKey}
      initialIndex={progress[session.key] ?? 0}
      onIndexChange={(i) => saveIndex(session.key, i)}
    />
  );
}
