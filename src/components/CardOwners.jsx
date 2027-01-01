import Avatar from './Avatar';
import { printingLabel } from '../utils/printings';

const copies = ({ normal, foil }) => [normal && `${normal} normal`, foil && `${foil} foil`].filter(Boolean).join(' + ');

// In a card's window: who else has it, with how many of which printing.
export default function CardOwners({ owners, wantedBy }) {
  return (
    <section className="card-owners" aria-label="Who has this card">
      <div className="printings-head">Who has it</div>
      {owners.length === 0 ? <p className="card-owners-none">No one else has this card.</p> : (
        <ul>
          {owners.map((o) => (
            <li key={o.id}>
              <span className="card-owner-qty">{o.total}</span>
              <Avatar name={o.name} src={o.avatar} size={28} />
              <span className="card-owner-text">
                <b>{o.name}</b>
                <span>{o.printings.map((p) => `${printingLabel(p.card)}: ${copies(p)}`).join(', ')}</span>
              </span>
              {o.uft ? <span className="card-owner-tag">Up for trade</span>
                : o.spare > 0 && <span className="card-owner-tag" title="Copies beyond a playset">{o.spare} spare</span>}
            </li>
          ))}
        </ul>
      )}
      {wantedBy.length > 0 && <p className="card-owners-wanted">Looking for it: {wantedBy.map((p) => p.name).join(', ')}</p>}
    </section>
  );
}
