import { useEffect, useMemo, useRef, useState } from 'react';
import './modals.css';
import { useModalFocus } from '../hooks/useModalFocus';

const KIND_LABEL = { page: 'Page', deck: 'Deck', build: 'Build', card: 'Card', action: 'Action' };
const MAX_CARDS = 8;

// Lower is better: exact, prefix, word prefix, then substring.
function score(text, q) {
  const t = text.toLowerCase();
  if (t === q) return 0;
  if (t.startsWith(q)) return 1;
  if (t.split(/[\s—·-]+/).some(w => w.startsWith(q))) return 2;
  return t.includes(q) ? 3 : -1;
}

/**
 * Ctrl+K jump-to: pages, decks, builds and cards. `items` is everything but
 * cards (each { id, kind, label, sub?, run }); cards are matched from
 * `cards` as you type so the list stays short.
 */
export default function CommandPalette({ items, cards, onCard, onClose }) {
  const [q, setQ] = useState('');
  const [ix, setIx] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const dialogRef = useRef(null);
  useModalFocus(dialogRef);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const results = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return items.filter(i => i.kind === 'page' || i.kind === 'action' || i.kind === 'deck').slice(0, 14);
    const scored = items
      .map(i => ({ i, s: score(`${i.label} ${i.sub ?? ''}`, query) }))
      .filter(x => x.s >= 0)
      .sort((a, b) => a.s - b.s || a.i.label.localeCompare(b.i.label))
      .map(x => x.i)
      .slice(0, 12);
    const seen = new Set();
    const cardHits = [];
    for (const c of cards) {
      const s = score(c.name, query);
      if (s < 0 || seen.has(c.name)) continue;
      seen.add(c.name);
      cardHits.push({ c, s });
    }
    cardHits.sort((a, b) => a.s - b.s || a.c.name.localeCompare(b.c.name));
    return [
      ...scored,
      ...cardHits.slice(0, MAX_CARDS).map(({ c }) => ({
        id: `card-${c.id}`, kind: 'card', label: c.name,
        sub: [c.classification?.type, c.set?.set_id].filter(Boolean).join(' · '),
        img: c.media?.image_url, run: () => onCard(c),
      })),
    ];
  }, [q, items, cards, onCard]);

  const sel = Math.min(ix, Math.max(0, results.length - 1));
  useEffect(() => {
    listRef.current?.querySelector(`[data-ix="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  function go(item) {
    if (!item) return;
    onClose();
    item.run();
  }
  function onKeyDown(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIx(Math.min(results.length - 1, sel + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIx(Math.max(0, sel - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(results[sel]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  }

  return (
    <div className="pt-overlay cp-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cp-dialog" role="dialog" aria-modal="true" aria-label="Go to" ref={dialogRef}>
        <div className="cp-search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => { setQ(e.target.value); setIx(0); }}
            onKeyDown={onKeyDown}
            placeholder="Jump to a page, deck, build or card…"
            role="combobox"
            aria-expanded="true"
            aria-controls="cp-list"
            aria-activedescendant={results[sel] ? `cp-${results[sel].id}` : undefined}
            aria-label="Search"
          />
          <kbd>Esc</kbd>
        </div>
        <ul className="cp-list" id="cp-list" role="listbox" ref={listRef}>
          {results.length === 0 && <li className="cp-empty">Nothing matches “{q}”.</li>}
          {results.map((r, i) => (
            <li
              key={r.id}
              id={`cp-${r.id}`}
              data-ix={i}
              role="option"
              aria-selected={i === sel}
              className={`cp-item${i === sel ? ' sel' : ''}`}
              onMouseMove={() => { if (i !== sel) setIx(i); }}
              onClick={() => go(r)}
            >
              <span className={`cp-kind k-${r.kind}`}>{KIND_LABEL[r.kind]}</span>
              {r.img && <img className="cp-thumb" src={r.img} alt="" loading="lazy" />}
              <span className="cp-label">{r.label}</span>
              {r.sub && <span className="cp-sub">{r.sub}</span>}
            </li>
          ))}
        </ul>
        <div className="cp-foot"><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>Enter</kbd> open · <kbd>Ctrl</kbd>+<kbd>K</kbd> anywhere</div>
      </div>
    </div>
  );
}
