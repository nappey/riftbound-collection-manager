import { useMemo } from 'react';
import { useSync } from '../sync/SyncContext';
import { usePlace } from '../hooks/usePlace';
import { borrowPlan, borrowText } from '../utils/team';
import Avatar from '../components/Avatar';
import TeamGate from './TeamGate';
import { CardGrid, CopyButton, TeamCard } from './TeamCards';
import './social.css';

// Team → Borrow: pick one of your decks and see who has the cards it still needs.

const cardsWord = (n) => `${n} card${n === 1 ? '' : 's'}`;

export default function BorrowPage({ decks, people, mine, cardById, printingsFor, onOpenModal, onOpenMember }) {
  const sync = useSync();
  const [deckId, setDeckId] = usePlace('borrow-deck', null);
  const [onlySpare, setOnlySpare] = usePlace('borrow-spare', false);
  const sorted = useMemo(() => [...decks].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)), [decks]);
  const deck = sorted.find((d) => d.id === deckId) ?? sorted[0] ?? null;
  const plan = useMemo(
    () => (deck && mine ? borrowPlan(deck, mine, people, cardById, printingsFor, { onlySpare }) : null),
    [deck, mine, people, cardById, printingsFor, onlySpare],
  );
  if (!sync.member) return <TeamGate title="Borrow" />;

  const covered = plan?.lenders.reduce((n, l) => n + l.n, 0) ?? 0;
  const missing = (plan?.short ?? 0) - covered;
  return (
    <div className="fr-page">
      <div className="fr-head">
        <div>
          <h1>Borrow for a deck</h1>
          <p className="muted">See who on the team has the cards you're missing. Any printing counts.</p>
        </div>
      </div>

      {!deck ? (
        <div className="fr-card fr-empty-card">
          <p><b>No decks yet.</b></p>
          <p className="settings-note">Build one in My Decks, then come back to see who can lend you the rest.</p>
        </div>
      ) : (
        <>
          <div className="fr-card bw-pick">
            <label>Deck
              <select className="settings-input" value={deck.id} onChange={(e) => setDeckId(e.target.value)}>
                {sorted.map((d) => <option key={d.id} value={d.id}>{d.name || 'Untitled deck'}</option>)}
              </select>
            </label>
            <label className="bw-check">
              <input type="checkbox" checked={onlySpare} onChange={(e) => setOnlySpare(e.target.checked)} />
              Only cards they have spare
            </label>
            {plan.short > 0 && <CopyButton text={borrowText(deck.name, plan)}>Copy as a message</CopyButton>}
            <p className="bw-sum" aria-live="polite">
              {plan.short === 0 ? 'You own every card in this deck.' : (
                <>You need <b>{cardsWord(plan.short)}</b>. The team {onlySpare ? 'can spare' : 'has'} <b>{covered}</b>{missing > 0 && <>, and {missing} {missing === 1 ? 'is' : 'are'} still missing</>}.</>
              )}
            </p>
          </div>

          {plan.lenders.map(({ person, n, cards }) => (
            <section key={person.id} className="fr-card">
              <div className="mp-head">
                <button className="tc-person" onClick={() => onOpenMember(person.id)}>
                  <Avatar name={person.name} src={person.avatar} size={32} /> {person.name}
                </button>
                <span className="muted">{cardsWord(n)}</span>
              </div>
              <CardGrid items={cards} render={(c) => (
                <TeamCard key={c.card.id} card={c.card} n={c.n} onOpenModal={onOpenModal}>
                  <span className={`tc-sub ${c.spare >= c.n ? 'ok' : 'ask'}`}>{c.spare >= c.n ? 'Spare' : c.spare > 0 ? `${c.spare} spare, ask for ${c.n - c.spare}` : 'Ask first'}</span>
                  {c.others.length > 0 && <span className="tc-sub">Also {c.others.map((p) => p.name).join(', ')}</span>}
                </TeamCard>
              )} />
            </section>
          ))}

          {plan.missing.length > 0 && (
            <section className="fr-card">
              <div className="mp-head"><h2>Still missing</h2><span className="muted">{cardsWord(missing)}</span></div>
              <CardGrid items={plan.missing} render={(c) => <TeamCard key={c.card.id} card={c.card} n={c.n} onOpenModal={onOpenModal} />} />
            </section>
          )}
          {plan.lenders.length > 0 && !onlySpare && (
            <p className="settings-note">"Spare" means copies past a playset, or marked Up For Trade. "Ask first" means they may be using it.</p>
          )}
        </>
      )}
    </div>
  );
}
