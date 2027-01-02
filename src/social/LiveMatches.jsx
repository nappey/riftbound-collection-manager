import CardImg from '../components/CardImg';
import Avatar from '../components/Avatar';
import { timeAgo } from '../sync/timeAgo';
import { liveStage } from '../utils/liveMatch';
import { recordText } from '../utils/matchups';
import './liveMatches.css';

// Teammates at an event right now: their opponent and the score as it changes.

const QUIET_MS = 3 * 60 * 1000; // say when it last changed once it's been this long
const shortName = (card) => card?.name?.split(/ - |, /)[0] ?? 'Unknown legend';

export const LiveTag = () => <span className="lv-tag">Live</span>;

function Side({ card, label, points, won }) {
  return (
    <span className={`lv-side${won ? ' ahead' : ''}`}>
      {card?.media?.image_url && <CardImg src={card.media.image_url} w={360} />}
      <span className="lv-name">{label}</span>
      {/* Keyed by the score, so a new point gives it a small bump */}
      {points != null && <b key={points}>{points}</b>}
    </span>
  );
}

/** pairing: who they're playing and where, as PlayRiftbound has it (pairingNow()). */
export function LiveMatch({ live, pairing, person, isMe, cardById, now, onOpen }) {
  const stage = liveStage(live);
  const mine = cardById.get(live.legendId), opp = live.oppId ? cardById.get(live.oppId) : null;
  const playing = stage.kind === 'playing';
  const inRound = stage.kind !== 'between' && live.bestOf === 3;
  const score = `${shortName(mine)} ${live.me}, ${shortName(opp)} ${live.them}`;
  const Tag = onOpen ? 'button' : 'div';
  return (
    <Tag className="lv-card" onClick={onOpen} aria-label={`${person.name}, ${live.event}, round ${live.round}${opp ? ` against ${opp.name}` : ''}. ${stage.text}${playing ? `. ${score}` : ''}`}>
      <span className="lv-top">
        <Avatar name={person.name} src={person.avatar} size={36} />
        <span className="lv-who"><b>{person.name}{isMe && <span className="fr-you">You</span>}</b><span>{live.event} · Round {live.round}</span></span>
        <span className="lv-record" title={`Rounds won and lost${live.draws ? ', then drawn' : ''}`}><b>{recordText({ w: live.wins, l: live.losses, d: live.draws })}</b><span>record</span></span>
      </span>
      <span className={`lv-board${opp || live.oppId ? '' : ' alone'}`}>
        <Side card={mine} label={shortName(mine)} points={playing ? live.me : null} won={playing && live.me > live.them} />
        {live.oppId && <Side card={opp} label={shortName(opp)} points={playing ? live.them : null} won={playing && live.them > live.me} />}
        {live.oppId && !playing && <span className="lv-vs">{inRound && (stage.w > 0 || stage.l > 0) ? `${stage.w}–${stage.l}` : 'vs'}</span>}
      </span>
      {pairing?.opp && <span className="lv-pairing">{pairing.label} · {pairing.table != null && <><b>Table {pairing.table}</b> · </>}vs <b>{pairing.opp}</b></span>}
      <span className="lv-foot">
        <span>{stage.text}</span>
        {inRound && playing && <span>Games {stage.w}–{stage.l}</span>}
        {now - live.at > QUIET_MS && <span>Updated {timeAgo(live.at, now)}</span>}
      </span>
    </Tag>
  );
}

export default function LiveMatches({ rows, cardById, now, onOpen }) {
  if (!rows.length) return null;
  return (
    <section className="lv" aria-label="Playing now">
      <h2>Playing now <LiveTag /></h2>
      <ul>
        {rows.map(({ live, person, isMe, pairing }) => (
          <li key={person.id}><LiveMatch live={live} pairing={pairing} person={person} isMe={isMe} cardById={cardById} now={now} onOpen={() => onOpen(person.id)} /></li>
        ))}
      </ul>
    </section>
  );
}
