import CardImg from './CardImg';
import { isBattlefield } from '../utils/playset';
import { energyCurve, groupByType, listCounts } from '../utils/deckView';
import './deckBoard.css';

// A deck shown as pictures (or a plain list), for the shared deck workspace and
// opened deck links. `changes` ({ main: { id: ±n }, sideboard }) is drawn on top:
// what's added is green, what's cut is red and stays in place.

const signed = (n) => `${n > 0 ? '+' : '−'}${Math.abs(n)}`;
const NO_CHANGES = { main: {}, sideboard: {} };

function Step({ card, n, zone, onStep }) {
  return (
    <span className="dk-step">
      <button onClick={() => onStep(zone, card, -1)} disabled={n <= 0} aria-label={`Suggest one fewer ${card.name}`}>−</button>
      <b>{n}</b>
      <button onClick={() => onStep(zone, card, 1)} aria-label={`Suggest one more ${card.name}`}>+</button>
    </span>
  );
}

export default function DeckBoard({ list, changes = NO_CHANGES, cardById, view = 'cards', championId = null, onStep, ownedOf, onOpenModal }) {
  const counts = listCounts(list, cardById);
  const zone = (title, key) => {
    const diff = changes[key] ?? {};
    const map = Object.fromEntries(Object.entries(list[key] ?? {}).filter(([, q]) => q > 0));
    for (const id of Object.keys(diff)) map[id] ??= 0; // cards being added
    const editable = onStep && key !== 'bench';
    if (!Object.keys(map).length && !(editable && key === 'sideboard')) return null;
    const delta = Object.values(diff).reduce((a, b) => a + b, 0);
    const count = key === 'bench' ? Object.values(map).reduce((a, b) => a + b, 0) : counts[key];
    const battle = key === 'main' ? counts.battlefields : 0;
    return (
      <section className={`dk-zone dk-${key}`} key={key}>
        <h3>
          {title} <span>{count}{battle ? ` + ${battle} battlefield${battle === 1 ? '' : 's'}` : ''}</span>
          {delta !== 0 && <b className={delta > 0 ? 'add' : 'cut'}>{signed(delta)}</b>}
        </h3>
        {!Object.keys(map).length && <p className="settings-note">Empty. Use + Side to add a card here.</p>}
        {groupByType(map, cardById).map(([type, cards]) => (
          <div key={type} className="dk-group">
            <h4>{type} <span>{cards.reduce((s, r) => s + r.qty + (diff[r.card.id] ?? 0), 0)}</span></h4>
            <ul className={view === 'cards' ? 'dk-tiles' : 'dk-rows'}>
              {cards.map(({ card, qty }) => {
                const d = diff[card.id] ?? 0;
                const n = qty + d;
                const own = ownedOf && key === 'main' ? ownedOf(card) : null;
                const short = own == null ? 0 : Math.max(0, qty - own);
                const cls = `${d > 0 ? ' add' : d < 0 ? ' cut' : ''}${n <= 0 ? ' out' : ''}`;
                const label = `${card.name}, ${n} cop${n === 1 ? 'y' : 'ies'}${d ? ` (${signed(d)})` : ''}`;
                const need = short > 0 && !onStep && <span className="dk-need" title={`You own ${own}`}>need {short}</span>;
                if (view !== 'cards') {
                  return (
                    <li key={card.id} className={`dk-row${cls}`}>
                      <span className="dk-qty">{n}</span>
                      <button className="dk-name" onClick={() => onOpenModal(card)}>{card.name}</button>
                      {d !== 0 && <b className="dk-d">{signed(d)}</b>}
                      {need}
                      {editable && <Step card={card} n={n} zone={key} onStep={onStep} />}
                    </li>
                  );
                }
                return (
                  <li key={card.id} className={`dk-tile${cls}${isBattlefield(card) ? ' wide' : ''}`}>
                    <button className="dk-art" onClick={() => onOpenModal(card)} aria-label={label} title={card.name}>
                      {card.media?.image_url ? <CardImg src={card.media.image_url} w={300} /> : <span className="dk-blank">{card.name}</span>}
                      {n > 0 && <span className="dk-n">{n}</span>}
                      {d !== 0 && <b className="dk-d">{n <= 0 ? 'Out' : signed(d)}</b>}
                      {card.id === championId && key === 'main' && <span className="dk-champ">Chosen</span>}
                      {need}
                    </button>
                    {editable ? <Step card={card} n={n} zone={key} onStep={onStep} /> : <span className="dk-caption">{card.name}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>
    );
  };
  return (
    <div className="dk-board">
      {zone('Main deck', 'main')}
      {zone('Sideboard', 'sideboard')}
      {!onStep && zone('Bench', 'bench')}
    </div>
  );
}

/** Cards | List switch. */
export function BoardViewSwitch({ view, onView }) {
  return (
    <div className="seg dk-view" role="group" aria-label="Show the deck as">
      {[['cards', 'Cards'], ['list', 'List']].map(([id, label]) => (
        <button key={id} className={view === id ? 'active' : ''} aria-pressed={view === id} onClick={() => onView(id)}>{label}</button>
      ))}
    </div>
  );
}

/** Energy curve. With `after`, the changed deck's bars are drawn over the current ones. */
export function EnergyCurve({ main, after = null, cardById, max = 7 }) {
  const now = energyCurve(main, cardById, max);
  const next = after ? energyCurve(after, cardById, max) : now;
  const top = Math.max(1, ...now, ...next);
  const label = (i) => (i === max ? `${max}+` : i);
  return (
    <div className="dk-curve" role="img" aria-label={`Energy curve: ${next.map((n, i) => `${n} at ${label(i)}`).join(', ')}`}>
      {next.map((n, i) => {
        const d = n - now[i];
        return (
          <span key={i} className="dk-bar" title={`${n} card${n === 1 ? '' : 's'} at ${label(i)} energy${d ? ` (${signed(d)})` : ''}`}>
            <i>{n || ''}</i>
            <span className="dk-bar-box">
              <span className="same" style={{ height: `${(Math.min(n, now[i]) / top) * 100}%` }} />
              {d !== 0 && <span className={d > 0 ? 'add' : 'cut'} style={{ height: `${(Math.abs(d) / top) * 100}%` }} />}
            </span>
            <em>{label(i)}</em>
          </span>
        );
      })}
    </div>
  );
}

/** The top of a shared deck: legend art, name, colors, totals and curve. Buttons go in `children`. */
export function DeckHero({ title, sub, identityCards, factions = [], list, limits, runes, own, cardById, headRef, children }) {
  const art = identityCards[0]?.media?.image_url;
  const n = listCounts(list, cardById);
  const runeRows = Object.entries(runes ?? {}).filter(([, q]) => q > 0);
  return (
    <header className="dk-hero">
      {art && <div className="dk-hero-art" aria-hidden="true"><CardImg src={art} w={900} /></div>}
      <div className="dk-hero-main">
        <h1 ref={headRef} tabIndex={-1}>{title}</h1>
        <div className="dk-hero-sub">{sub}</div>
        <div className="dk-facts">
          {factions.map((f) => <span key={f} className="dk-domain" style={{ '--dc': `var(--d-${String(f).toLowerCase()})` }}>{f}</span>)}
          <span><b>{n.main}</b>/{limits.main} main</span>
          {n.battlefields > 0 && <span><b>{n.battlefields}</b> battlefield{n.battlefields === 1 ? '' : 's'}</span>}
          {runeRows.length > 0 && <span>{runeRows.map(([f, q]) => `${q} ${f}`).join(' · ')} runes</span>}
          {n.sideboard > 0 && <span><b>{n.sideboard}</b> sideboard</span>}
        </div>
        {own && own.need > 0 && (
          <div className="dk-own">
            <span className="dk-meter"><span style={{ width: `${Math.round((own.have / own.need) * 100)}%` }} /></span>
            You own {own.have} of {own.need}
          </div>
        )}
        <div className="dk-hero-actions">{children}</div>
      </div>
      {n.main > 0 && <EnergyCurve main={list.main} cardById={cardById} />}
    </header>
  );
}

/**
 * A change as pictures: what goes out, then what comes in. `checked` marks the
 * parts that no longer fit the list. `onUndo(row)` adds a button to take one back.
 */
export function SwapDiff({ rows, checked = false, onOpenModal, onUndo }) {
  const side = (title, cls, items) => items.length > 0 && (
    <div className={`sw-side ${cls}`}>
      <h4>{title} <span>{items.reduce((n, r) => n + Math.abs(r.want), 0)}</span></h4>
      <ul>
        {items.map((r) => {
          const { zone, card, want, fits } = r;
          const gone = checked && fits !== want;
          const why = fits ? `Only ${Math.abs(fits)} still fit${Math.abs(fits) === 1 ? 's' : ''}` : 'No longer fits';
          return (
            <li key={`${zone}-${card.id}`} className={`${isBattlefield(card) ? 'wide' : ''}${gone && !fits ? ' gone' : ''}`}>
              <button className="sw-card" onClick={() => onOpenModal(card)} aria-label={`${signed(want)} ${card.name}${zone === 'sideboard' ? ', sideboard' : ''}`} title={card.name}>
                {card.media?.image_url ? <CardImg src={card.media.image_url} w={220} /> : <span className="dk-blank">{card.name}</span>}
                <b>{signed(want)}</b>
                {zone === 'sideboard' && <em>Side</em>}
              </button>
              <span className="sw-name">{card.name}</span>
              {gone && <span className="sw-why">{why}</span>}
              {onUndo && <button className="sw-undo" onClick={() => onUndo(r)} aria-label={`Take back ${signed(want)} ${card.name}`}>✕</button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
  const out = rows.filter((r) => r.want < 0), into = rows.filter((r) => r.want > 0);
  return (
    <div className="sw">
      {side('Out', 'cut', out)}
      {out.length > 0 && into.length > 0 && <span className="sw-arrow" aria-hidden="true">→</span>}
      {side('In', 'add', into)}
    </div>
  );
}
