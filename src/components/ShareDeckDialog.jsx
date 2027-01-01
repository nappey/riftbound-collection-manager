import { useEffect, useRef, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { sharePayload, shareUrl } from '../utils/shareLink';
import './modals.css';
import './deckBoard.css';

const CHAT_LIMIT = 2000; // longest message Discord takes

/**
 * Make a link to a decklist. `lists`: [{ id, label, name, list, notes }], the
 * first one picked. The whole list travels inside the link, so nothing is uploaded.
 */
export default function ShareDeckDialog({ lists, gameId, identityIds, bonusLegendIds, onClose }) {
  const ref = useRef(null);
  const inputRef = useRef(null);
  useModalFocus(ref);
  const [pick, setPick] = useState(lists[0].id);
  const [withNotes, setWithNotes] = useState(false);
  const [made, setMade] = useState(null); // { key, url }
  const [copied, setCopied] = useState(null); // the url that was copied
  const cur = lists.find((l) => l.id === pick) ?? lists[0];
  const payload = JSON.stringify(sharePayload({ gameId, name: cur.name, identityIds, bonusLegendIds, list: cur.list, notes: withNotes ? cur.notes : '' }));
  useEffect(() => {
    let live = true;
    shareUrl(JSON.parse(payload)).then((url) => { if (live) setMade({ key: payload, url }); });
    return () => { live = false; };
  }, [payload]);
  const url = made?.key === payload ? made.url : '';

  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(url); } catch { inputRef.current?.select(); }
  }
  return (
    <div className="pt-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="pt-dialog sl-dialog" role="dialog" aria-modal="true" aria-labelledby="sl-title" ref={ref} tabIndex={-1}>
        <div className="pt-head">
          <div><h2 id="sl-title">Get a link</h2><p>Anyone who opens it sees the list as cards, with no sign-in. Discord shows a preview of it.</p></div>
          <button className="pt-x" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {lists.length > 1 && (
          <label className="sl-field">Which list
            <select value={pick} onChange={(e) => setPick(e.target.value)}>
              {lists.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </label>
        )}
        {cur.notes && (
          <label className="sl-check"><input type="checkbox" checked={withNotes} onChange={(e) => setWithNotes(e.target.checked)} /> Include your notes</label>
        )}
        <div className="sl-link">
          <input ref={inputRef} readOnly value={url} placeholder="Making the link…" aria-label="Link to this decklist" onFocus={(e) => e.target.select()} />
          <button className="btn primary" disabled={!url} onClick={copy}>{url && copied === url ? '✓ Copied' : 'Copy link'}</button>
        </div>
        <p className="sl-note">
          The link keeps the list as it is now. If you change the deck, make a new one.
          {url.length > CHAT_LIMIT && ' This one is too long for a Discord message; leave the notes out to shorten it.'}
        </p>
        <div className="sl-more">
          <a className={`btn ghost${url ? '' : ' disabled'}`} href={url || undefined} target="_blank" rel="noreferrer">Open it</a>
          {typeof navigator.share === 'function' && <button className="btn ghost" disabled={!url} onClick={() => navigator.share({ title: cur.name, url }).catch(() => { /* closed without sharing */ })}>Share…</button>}
        </div>
      </div>
    </div>
  );
}
