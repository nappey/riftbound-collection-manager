import { useMemo } from 'react';
import { useSync } from '../sync/SyncContext';
import { usePlace } from '../hooks/usePlace';
import { wantedBoard } from '../utils/team';
import Avatar from '../components/Avatar';
import TeamGate from './TeamGate';
import { CardGrid, Seg, TeamCard } from './TeamCards';
import './social.css';

// Team → Wanted: every card anyone is looking for, and who can spare one.

const FILTERS = {
  all: () => true,
  help: (r) => r.youCanHelp,
  mine: (r) => r.forYou,
  none: (r) => r.spare.length === 0,
};
const EMPTY = {
  all: "Nobody is looking for anything yet. Mark a card Looking For in its window and it shows up here for the team.",
  help: "You don't have spares of anything teammates want right now.",
  mine: 'Mark cards Looking For in their window to add them here.',
  none: 'Someone can spare every card on the board.',
};

export default function WantedPage({ people, mine, cardById, onOpenModal, onOpenMember }) {
  const sync = useSync();
  const [filter, setFilter] = usePlace('wanted-filter', 'all');
  const board = useMemo(() => (mine ? wantedBoard([mine, ...people], cardById, mine.id) : []), [mine, people, cardById]);
  if (!sync.member) return <TeamGate title="Wanted" />;

  const count = (k) => board.filter(FILTERS[k]).length;
  const rows = board.filter(FILTERS[filter] ?? FILTERS.all);
  const who = (p) => (p.id === mine.id ? 'You' : p.name);
  return (
    <div className="fr-page">
      <div className="fr-head">
        <div>
          <h1>Wanted</h1>
          <p className="muted">Cards the team is looking for, and who can spare one.</p>
        </div>
        <Seg label="Show" value={filter} onChange={setFilter}
          options={[['all', `All ${count('all')}`], ['help', `You can help ${count('help')}`], ['mine', `Yours ${count('mine')}`], ['none', `No spares ${count('none')}`]]} />
      </div>
      <section className="fr-card">
        {rows.length === 0 ? <p className="settings-note">{EMPTY[filter] ?? EMPTY.all}</p> : (
          <div className="wn">
            <CardGrid key={filter} items={rows} render={({ card, wantedBy, spare, youCanHelp }) => (
              <TeamCard key={card.id} card={card} tag={youCanHelp ? 'You have a spare' : null} onOpenModal={onOpenModal}>
                <span className="wn-who">
                  {wantedBy.map((p) => (
                    <button key={p.id} className="tc-person small" onClick={() => onOpenMember(p.id)}><Avatar name={p.name} src={p.avatar} size={18} /> {who(p)}</button>
                  ))}
                </span>
                <span className={`tc-sub ${spare.length ? 'ok' : ''}`}>
                  {spare.length ? `Spare: ${spare.map((s) => `${who(s.person)} ${s.n}`).join(', ')}` : 'Nobody has a spare'}
                </span>
              </TeamCard>
            )} />
          </div>
        )}
      </section>
    </div>
  );
}
