import { useState } from 'react';
import CardImg from '../components/CardImg';
import { isBattlefield } from '../utils/playset';
import '../components/deckBoard.css';

// Card pictures for the Team pages, and the small buttons they share.

/** One card: `n` is the number on it, `tag` a short label on the picture, `children` the lines under its name. */
export function TeamCard({ card, n = null, tag = null, onOpenModal, children }) {
  return (
    <li className={`dk-tile${isBattlefield(card) ? ' wide' : ''}`}>
      <button className="dk-art" onClick={() => onOpenModal(card)} aria-label={`${n ? `${n} ` : ''}${card.name}`} title={card.name}>
        {card.media?.image_url ? <CardImg src={card.media.image_url} w={260} /> : <span className="dk-blank">{card.name}</span>}
        {tag && <span className="tc-tag">{tag}</span>}
        {n != null && <span className="dk-n">{n}</span>}
      </button>
      <span className="dk-caption">{card.name}</span>
      {children}
    </li>
  );
}

/** A grid that shows the first `step` items, with a button for more. `render` draws one. */
export function CardGrid({ items, step = 24, render }) {
  const [shown, setShown] = useState(step);
  return (
    <>
      <ul className="dk-tiles">{items.slice(0, shown).map(render)}</ul>
      {items.length > shown && (
        <button className="btn tc-more" onClick={() => setShown((n) => n + step * 3)}>Show more ({items.length - shown} left)</button>
      )}
    </>
  );
}

export function CopyButton({ text, children = 'Copy' }) {
  const [state, setState] = useState(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState('Copied'); } catch { setState("Couldn't copy"); }
    setTimeout(() => setState(null), 1800);
  };
  return <button className="btn" onClick={copy}><span aria-live="polite">{state ?? children}</span></button>;
}

export function Seg({ label, value, options, onChange }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} className={value === id ? 'active' : ''} aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>
      ))}
    </div>
  );
}
