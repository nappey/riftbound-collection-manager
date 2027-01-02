import { useState } from 'react';
import Avatar from '../components/Avatar';
import CardImg from '../components/CardImg';
import { gamesText, RESULT_CLASS, RESULT_NAME, recordText } from '../utils/matchups';
import './eventResults.css';

const day = (ts) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const Thumb = ({ card }) => <span className="er-thumb">{card?.media?.image_url && <CardImg src={card.media.image_url} alt="" w={120} />}</span>;

/**
 * Finished events, each opening to its rounds: everyone's on Home, one person's
 * on their profile (leave out onOpenMember). rows: teamResults(); few: how many
 * before "Show all". Ones from PlayRiftbound (withFetched()) have opponents' names in
 * place of legends, and where they finished.
 */
export default function EventResults({ rows, few, myId, cardById, onOpenMember, onOpenModal }) {
  const [all, setAll] = useState(false);
  const isMe = (p) => p.id !== null && p.id === myId;
  return (
    <>
      <div className="er">
        {(all ? rows : rows.slice(0, few)).map(({ person, event, ...record }) => {
          const legend = cardById.get(event.legendId);
          return (
            <details key={`${person.id ?? person.name}/${event.id}`}>
              <summary>
                {onOpenMember ? <Avatar name={person.name} src={person.avatar} size={40} /> : <Thumb card={legend} />}
                <span className="er-what">
                  <b>{onOpenMember ? `${isMe(person) ? 'You' : person.name} · ${event.name}` : event.name}</b>
                  <span>{[day(event.ts), legend?.name, record.rank && `Finished #${record.rank}`].filter(Boolean).join(' · ')}</span>
                </span>
                <strong aria-label={`Record ${recordText(record)}`}>{recordText(record)}</strong>
              </summary>
              <ol>
                {event.rounds.map((r, i) => {
                  const opp = cardById.get(r.opp);
                  return (
                    <li key={i}>
                      <span className="er-n">{r.label && !r.label.startsWith('Round') ? r.label : `R${i + 1}`}</span>
                      {r.name ? <b>{r.name}</b> : <button onClick={() => opp && onOpenModal(opp)} disabled={!opp}><Thumb card={opp} />{opp?.name ?? 'Unknown legend'}</button>}
                      {r.games && <span>{gamesText(r.games)}</span>}
                      <span className={`db-match-badge ${RESULT_CLASS[r.result]}`}>{RESULT_NAME[r.result]}</span>
                    </li>
                  );
                })}
              </ol>
              {onOpenMember && person.id && <button className="btn er-open" onClick={() => onOpenMember(person.id)}>{isMe(person) ? 'Your profile' : `${person.name}'s profile`}</button>}
            </details>
          );
        })}
      </div>
      {!all && rows.length > few && <button className="btn er-all" onClick={() => setAll(true)}>Show all {rows.length} events</button>}
    </>
  );
}
