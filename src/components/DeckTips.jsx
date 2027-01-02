import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { deckTips, placeTip } from '../utils/deckTips';
import { reduceMotion } from '../utils/displayPrefs';
import './deckTips.css';

/**
 * A short tour of the deck builder. Each tip points at the real thing, which
 * keeps working: trying it ticks the tip off. Closing or finishing it is for good.
 * now: see utils/deckTips.js. onStart(): it's
 * showing, so keep it up when the page moves on. onGo(place): show the view a tip is about.
 */
export default function DeckTips({ phone, now, onStart, onGo, onClose }) {
  const tips = deckTips(phone);
  const start = useEffectEvent(() => onStart());
  useEffect(() => { start(); }, []);
  const [at, setAt] = useState(0);
  const i = Math.min(at, tips.length - 1), tip = tips[i];
  const go = (n) => { if (tips[n].go) onGo(tips[n].go); setAt(n); };
  return (
    <Tip
      key={tip.id} tip={tip} side={phone ? 'corner' : tip.side} now={now} n={i + 1} of={tips.length}
      onBack={i > 0 ? () => go(i - 1) : null}
      onNext={i < tips.length - 1 ? () => go(i + 1) : null} onClose={onClose}
    />
  );
}

const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
const find = (at) => { for (const s of at) { const el = [...document.querySelectorAll(s)].find(visible); if (el) return el; } return null; };

function Tip({ tip, side, now, n, of, onBack, onNext, onClose }) {
  const [was] = useState(now);
  const [tried, setTried] = useState(false);
  if (!tried && tip.done?.(was, now)) setTried(true); // stays ticked once done
  const box = useRef(null);
  const [spot, setSpot] = useState(null); // { ring, left, top }

  // Stay beside the target as the page scrolls, resizes and changes.
  useLayoutEffect(() => {
    let last = '';
    const look = () => {
      if (!box.current) return;
      const el = find(tip.at);
      const r = el?.getBoundingClientRect();
      const W = document.documentElement.clientWidth, H = window.innerHeight;
      // Phones: above the bar at the bottom, where results stay in view.
      const bar = document.querySelector('.db-bottomnav')?.getBoundingClientRect();
      const on = r && r.bottom > 0 && r.top < H && r.right > 0 && r.left < W;
      const ring = on ? { left: r.left - 4, top: r.top - 4, width: r.width + 8, height: r.height + 8 } : null;
      const next = { ring, ...placeTip(on ? r : null, { w: box.current.offsetWidth, h: box.current.offsetHeight }, { w: W, h: bar?.height ? bar.top : H }, side) };
      const key = JSON.stringify(next);
      if (key !== last) { last = key; setSpot(next); }
    };
    find(tip.at)?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    look();
    const id = setInterval(look, 250);
    window.addEventListener('scroll', look, true);
    window.addEventListener('resize', look);
    return () => { clearInterval(id); window.removeEventListener('scroll', look, true); window.removeEventListener('resize', look); };
  }, [tip, side]);

  // Moving on with the keyboard keeps you on the tip.
  const nextRef = useRef(null);
  useEffect(() => { if (document.activeElement === document.body && n > 1) nextRef.current?.focus({ preventScroll: true }); }, [n]);

  return (
    <>
      {spot?.ring && <div className={`dt-ring${reduceMotion() ? '' : ' moving'}`} style={spot.ring} aria-hidden="true" />}
      <section
        ref={box} className="dt-tip" aria-label="Deck builder tips"
        style={spot ? { left: spot.left, top: spot.top } : { visibility: 'hidden' }}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      >
        <header>
          <span>Tip {n} of {of}</span>
          <button type="button" className="dt-x" onClick={onClose} aria-label="Close tips" title="Close tips for good">✕</button>
        </header>
        <div aria-live="polite">
          <h2>{tip.title}</h2>
          <p>{tip.text}</p>
          {tip.tryIt && <p className={`dt-try${tried ? ' done' : ''}`}><i aria-hidden="true">{tried ? '✓' : ''}</i>{tried ? 'Done' : <><b>Try it:</b> {tip.tryIt}</>}</p>}
        </div>
        <footer>
          {onNext && <button type="button" className="btn ghost" onClick={onClose}>Skip tips</button>}
          <span />
          {onBack && <button type="button" className="btn" onClick={onBack}>Back</button>}
          <button type="button" ref={nextRef} className="btn primary" onClick={onNext ?? onClose}>{onNext ? 'Next' : 'Got it'}</button>
        </footer>
      </section>
    </>
  );
}
