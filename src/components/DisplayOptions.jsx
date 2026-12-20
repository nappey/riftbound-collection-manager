import { useRef, useState } from 'react';
import { loadDisplayPrefs, saveDisplayPrefs, TEXT_SIZES } from '../utils/displayPrefs';
import { useModalFocus } from '../hooks/useModalFocus';
import './modals.css';

const ROWS = [
  ['text', 'Text size', TEXT_SIZES],
  ['contrast', 'Contrast', [['normal', 'Normal'], ['high', 'High']]],
  ['motion', 'Motion', [['system', 'Follow system'], ['reduce', 'Reduce']]],
];

/** Text size, contrast and motion. Saved on this device. */
export default function DisplayOptions() {
  const [prefs, setPrefs] = useState(loadDisplayPrefs);
  return (
    <div className="do-rows">
      {ROWS.map(([key, label, options]) => (
        <div key={key} className="do-row">
          <span id={`do-${key}`}>{label}</span>
          <div className="seg" role="group" aria-labelledby={`do-${key}`}>
            {options.map(([v, text]) => (
              <button key={v} className={prefs[key] === v ? 'active' : ''} aria-pressed={prefs[key] === v}
                onClick={() => { const p = { ...prefs, [key]: v }; setPrefs(p); saveDisplayPrefs(p); }}>{text}</button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function DisplayDialog({ onClose }) {
  const ref = useRef(null);
  useModalFocus(ref);
  return (
    <div className="pt-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pt-dialog do-dialog" role="dialog" aria-modal="true" aria-label="Display options" tabIndex={-1} ref={ref} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <header className="pt-head"><div><h2>Display</h2><p>Saved on this device.</p></div><button className="pt-x" onClick={onClose} aria-label="Close">✕</button></header>
        <DisplayOptions />
      </div>
    </div>
  );
}
