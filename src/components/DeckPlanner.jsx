import { useState } from 'react';
import { buyList, contested, moveList } from '../utils/deckPlanner';
import { fmt$ } from '../utils/analysis';
import './compare.css';

/**
 * Several decks from one collection: a single buy list, the cards decks
 * compete for, and what to move when switching from one deck to another.
 * `wants` comes from deckWants(). Without a collection (the website) every
 * card counts as needed.
 */
export default function DeckPlanner({ wants, cardById, ownership, ownedOf, priceOf, onOpenCard, onBack }) {
  const [off, setOff] = useState([]); // unticked decks
  const [tab, setTab] = useState('buy');
  const [together, setTogether] = useState(false);
  const [move, setMove] = useState({ from: wants[0]?.id, to: wants[1]?.id });
  const [packed, setPacked] = useState([]);
  const [copied, setCopied] = useState(false);
  const chosen = wants.filter(w => !off.includes(w.id));
  const name = (id) => cardById.get(id)?.name ?? id;

  const buy = buyList(chosen, ownedOf, { together })
    .filter(r => r.short > 0 && cardById.has(r.id))
    .map(r => ({ ...r, price: priceOf(r.id) }))
    .sort((a, b) => (b.price ?? 0) * b.short - (a.price ?? 0) * a.short || name(a.id).localeCompare(name(b.id)));
  const cards = buy.reduce((n, r) => n + r.short, 0);
  const cost = buy.reduce((n, r) => n + (r.price ?? 0) * r.short, 0);
  const unpriced = buy.filter(r => r.price == null).length;
  // With no collection, any card in two decks is shared.
  const shared = (ownership ? contested(chosen, ownedOf) : buyList(chosen, () => 0).filter(r => r.decks.length > 1))
    .filter(r => cardById.has(r.id));

  const from = wants.find(w => w.id === move.from), to = wants.find(w => w.id === move.to);
  // Without a collection, assume exactly the copies the first deck holds.
  const moves = from && to && from !== to ? moveList(from, to, ownership ? ownedOf : (id) => from.cards[id] ?? 0).filter(m => cardById.has(m.id)).sort((a, b) => name(a.id).localeCompare(name(b.id))) : [];
  const setPair = (p) => { setMove(m => ({ ...m, ...p })); setPacked([]); };

  async function copy() {
    await navigator.clipboard.writeText(buy.map(r => `${r.short} ${name(r.id)}`).join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }
  const deckChips = (r) => <span className="dp-in">{r.decks.map(d => <span key={d.id}>{d.name} ×{d.qty}</span>)}</span>;
  const cardBtn = (r, ids) => <button onClick={() => onOpenCard(cardById.get(r.id), ids)}>{name(r.id)}</button>;

  return (
    <div className="dp">
      <div className="dp-head">
        <button className="btn ghost" onClick={onBack}>‹ Decks</button>
        <h2>Plan your decks</h2>
      </div>
      <fieldset className="dp-decks">
        <legend>Decks to include</legend>
        {wants.map(w => (
          <label key={w.id}>
            <input type="checkbox" checked={!off.includes(w.id)} onChange={() => setOff(o => (o.includes(w.id) ? o.filter(x => x !== w.id) : [...o, w.id]))} />
            {w.name || 'Untitled deck'}
          </label>
        ))}
      </fieldset>
      <div className="seg" role="group" aria-label="What to plan" style={{ justifySelf: 'start' }}>
        <button className={tab === 'buy' ? 'active' : ''} aria-pressed={tab === 'buy'} onClick={() => setTab('buy')}>{ownership ? 'Cards to buy' : 'All cards needed'}</button>
        <button className={tab === 'shared' ? 'active' : ''} aria-pressed={tab === 'shared'} onClick={() => setTab('shared')}>Shared cards</button>
      </div>

      {tab === 'buy' ? (<>
        <div className="dp-opts">
          <span className="dp-total"><b>{cards}</b> card{cards === 1 ? '' : 's'} · <b>{fmt$(cost)}</b>{unpriced ? ` + ${unpriced} without a price` : ''}</span>
          <label><input type="checkbox" checked={together} onChange={(e) => setTogether(e.target.checked)} /> Keep every deck built at once</label>
          <button className="btn" onClick={copy} disabled={!buy.length}>{copied ? '✓ Copied' : 'Copy list'}</button>
        </div>
        <p>{together ? 'Counts a full set of copies for each deck.' : 'Counts a card shared by several decks once, so you’d move copies between them.'} Bench cards aren’t counted.{ownership ? '' : ' The website doesn’t know which cards you own; the desktop app leaves those out.'}</p>
        {buy.length ? (
          <div className="dp-scroll">
            <table className="dp-table">
              <thead><tr><th>Card</th><th className="n">{ownership ? 'Buy' : 'Need'}</th>{ownership && <th className="n opt">Have</th>}<th className="n">Cost</th><th className="opt">Decks</th></tr></thead>
              <tbody>{buy.map(r => (
                <tr key={r.id}>
                  <th scope="row">{cardBtn(r, buy.map(x => x.id))}</th>
                  <td className="n">{r.short}</td>
                  {ownership && <td className="n opt">{r.owned}</td>}
                  <td className="n">{r.price == null ? '—' : fmt$(r.price * r.short)}</td>
                  <td className="opt">{deckChips(r)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p>{chosen.length ? 'You own everything these decks need.' : 'Choose at least one deck.'}</p>}
      </>) : (<>
        <div className="dp-move">
          <h3>Switch from one deck to another</h3>
          <div className="dp-move-pick">
            <label>Take apart<select value={move.from} onChange={(e) => setPair({ from: e.target.value })}>{wants.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
            <label>Build<select value={move.to ?? ''} onChange={(e) => setPair({ to: e.target.value })}>{wants.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
          </div>
          {from === to ? <p>Choose two different decks.</p>
            : moves.length ? (
              <ul>{moves.map(m => (
                <li key={m.id}><label><input type="checkbox" checked={packed.includes(m.id)} onChange={() => setPacked(p => (p.includes(m.id) ? p.filter(x => x !== m.id) : [...p, m.id]))} /> {m.qty} {name(m.id)}</label></li>
              ))}</ul>
            ) : <p>Nothing to move between these two decks.</p>}
        </div>
        <p>{ownership ? 'Cards two or more of these decks need, where you don’t own enough for all of them at once.' : 'Cards played by two or more of these decks.'}</p>
        {shared.length ? (
          <div className="dp-scroll">
            <table className="dp-table">
              <thead><tr><th>Card</th>{ownership && <th className="n">Have</th>}<th>Decks</th></tr></thead>
              <tbody>{shared.map(r => (
                <tr key={r.id}><th scope="row">{cardBtn(r, shared.map(x => x.id))}</th>{ownership && <td className="n">{r.owned} of {r.need}</td>}<td>{deckChips(r)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p>None of the chosen decks compete for a card.</p>}
      </>)}
    </div>
  );
}
