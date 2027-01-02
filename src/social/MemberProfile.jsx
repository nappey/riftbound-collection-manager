import { useMemo, useState } from 'react';
import EventResults from './EventResults';
import { teamResults } from '../utils/events';
import { withFetched } from '../utils/teamEvents';
import { useTeamEvents } from './useTeamEvents';
import { useGame } from '../games/GameContext';
import { usePlace } from '../hooks/usePlace';
import { timeAgo } from '../sync/timeAgo';
import { cardTarget, fmt$, ownedTotal, unitPrice } from '../utils/analysis';
import { searcher } from '../utils/search';
import { heldOf, setProgress, spareOf, swapsFor } from '../utils/team';
import Avatar from '../components/Avatar';
import DeckTile from './DeckTile';
import { CardGrid, CopyButton, Seg, TeamCard } from './TeamCards';

// One member: what you two could swap, their shared decks, how far they are
// through each set, and their cards next to yours.

const worth = (rows, prices) => rows.reduce((n, r) => n + (unitPrice(r.card, prices) ?? 0) * r.n, 0);
const totalOf = (rows) => rows.reduce((n, r) => n + r.n, 0);

function SwapSide({ title, rows, empty, prices, onOpenModal }) {
  const value = worth(rows, prices);
  return (
    <div className="mp-side">
      <h3>{title} {rows.length > 0 && <span>{totalOf(rows)}{value > 0 && ` · ${fmt$(value)}`}</span>}</h3>
      {rows.length === 0 ? <p className="settings-note">{empty}</p> : (
        <CardGrid items={rows} step={12} render={({ card, n }) => {
          const price = unitPrice(card, prices);
          return (
            <TeamCard key={card.id} card={card} n={n} onOpenModal={onOpenModal}>
              {price != null && <span className="tc-sub">{fmt$(price)}</span>}
            </TeamCard>
          );
        }} />
      )}
    </div>
  );
}

const swapText = (name, get, give) => [
  `Swap with ${name}?`,
  ...(get.length ? ['', 'I could use:', ...get.map((r) => `- ${r.n} ${r.card.name}`)] : []),
  ...(give.length ? ['', 'I can give:', ...give.map((r) => `- ${r.n} ${r.card.name}`)] : []),
].join('\n');

function Swaps({ person, me, cards, prices, onOpenModal }) {
  const byPrice = (rows) => [...rows].sort((a, b) => (unitPrice(b.card, prices) ?? 0) - (unitPrice(a.card, prices) ?? 0) || a.card.name.localeCompare(b.card.name));
  const get = swapsFor(person, me, cards), give = swapsFor(me, person, cards);
  // Start on the wanted lists, unless neither has a match.
  const [picked, setPicked] = useState(null);
  const kind = picked ?? (get.wanted.length || give.wanted.length ? 'wanted' : 'gaps');
  const theyGive = byPrice(get[kind]), youGive = byPrice(give[kind]);
  const wanted = kind === 'wanted';
  return (
    <section className="fr-card">
      <div className="mp-head">
        <h2>Swaps</h2>
        <Seg label="Which cards" value={kind} onChange={setPicked} options={[['wanted', 'On your wanted lists'], ['gaps', 'To finish playsets']]} />
        {(theyGive.length > 0 || youGive.length > 0) && <CopyButton text={swapText(person.name, theyGive, youGive)}>Copy as a message</CopyButton>}
      </div>
      <div className="mp-swaps" key={kind}>
        <SwapSide title={`${person.name} has for you`} rows={theyGive} prices={prices} onOpenModal={onOpenModal}
          empty={wanted ? `${person.name} has no spares of cards on your looking-for list.` : `${person.name} has no spares you're short of.`} />
        <SwapSide title={`You have for ${person.name}`} rows={youGive} prices={prices} onOpenModal={onOpenModal}
          empty={wanted ? `You have no spares of cards ${person.name} is looking for.` : `You have no spares ${person.name} is short of.`} />
      </div>
    </section>
  );
}

function Collection({ person, me, isMe, cards, onOpenModal }) {
  const game = useGame();
  const [mode, setMode] = usePlace('member-mode', 'all');
  const [set, setSet] = usePlace('member-set', '');
  const [search, setSearch] = usePlace('member-search', '');
  const held = useMemo(() => cards.filter((c) => heldOf(c, person) > 0), [cards, person]);
  const sets = game.setOrder.filter((id) => held.some((c) => c.set?.set_id === id));
  const matches = searcher(search);
  const rows = held.filter((c) => (mode !== 'missing' || !heldOf(c, me)) && (mode !== 'spare' || spareOf(c, person) > 0)
    && (!set || c.set?.set_id === set) && (!matches || matches(c.name)));
  const modes = [['all', 'All'], ...(isMe ? [] : [['missing', "You don't have"]]), ['spare', 'Spares']];
  return (
    <section className="fr-card">
      <div className="mp-head">
        <h2>{isMe ? 'Your' : `${person.name}'s`} cards <span className="muted">{rows.length}</span></h2>
        <Seg label="Which cards" value={isMe && mode === 'missing' ? 'all' : mode} onChange={setMode} options={modes} />
        <select className="settings-input" aria-label="Set" value={set} onChange={(e) => setSet(e.target.value)}>
          <option value="">Every set</option>
          {sets.map((id) => <option key={id} value={id}>{game.setLabels[id] ?? id}</option>)}
        </select>
        <input className="settings-input" type="search" placeholder="Search…" aria-label="Search their cards" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {rows.length === 0 ? <p className="settings-note">No cards match.</p> : (
        <CardGrid key={`${mode}|${set}|${search}`} items={rows} render={(card) => {
          const mine = heldOf(card, me), spare = spareOf(card, person);
          return (
            <TeamCard key={card.id} card={card} n={heldOf(card, person)} tag={spare > 0 ? `${spare} spare` : null} onOpenModal={onOpenModal}>
              {!isMe && <span className="tc-sub">{mine ? `You have ${mine}` : "You don't have it"}</span>}
            </TeamCard>
          );
        }} />
      )}
    </section>
  );
}

export default function MemberProfile({ person, me, isMe, savedAt, decks, results, cards, cardById, prices, now, live, onBack, onOpenDeck, onOpenModal }) {
  const game = useGame();
  const progress = useMemo(() => setProgress(person, cards, game.setOrder), [person, cards, game.setOrder]);
  const mine = useMemo(() => new Map(setProgress(me, cards, game.setOrder).map((s) => [s.id, s])), [me, cards, game.setOrder]);
  const owned = cards.filter((c) => heldOf(c, person) > 0).length;
  const playsets = cards.filter((c) => ownedTotal(c, person.collection, person.foil) >= cardTarget(c)).length;
  const started = useTeamEvents()?.started;
  const events = useMemo(() => withFetched(teamResults([{ id: person.id, name: person.name, results }]), started ?? [], [{ id: person.id, name: person.name }])
    .filter((r) => r.person.id === person.id), [person.id, person.name, results, started]);
  const synced = isMe || !!savedAt;
  return (
    <div className="fr-page mp">
      <button className="btn ghost ws-back" onClick={onBack}>‹ Members</button>
      <header className="mp-top">
        <Avatar name={person.name} src={person.avatar} size={64} />
        <div>
          <h1>{person.name}{isMe && <span className="fr-you">You</span>}</h1>
          <p className="muted">
            {synced ? <>{owned} card{owned === 1 ? '' : 's'} · {playsets} playset{playsets === 1 ? '' : 's'} · {decks.length} shared deck{decks.length === 1 ? '' : 's'}</> : "Hasn't synced yet"}
            {savedAt && !isMe ? ` · active ${timeAgo(savedAt, now)}` : ''}
          </p>
          {isMe && <p className="muted">This is what your team can see.</p>}
        </div>
      </header>

      {live}
      {!synced ? (
        <div className="fr-card"><p className="settings-note">Their cards and decks show up here once they've opened the site and synced.</p></div>
      ) : (
        <>
          {!isMe && <Swaps person={person} me={me} cards={cards} prices={prices} onOpenModal={onOpenModal} />}
          {events.length > 0 && (
            <section className="fr-card">
              <h2>Events</h2>
              <EventResults rows={events} few={5} cardById={cardById} onOpenModal={onOpenModal} />
            </section>
          )}
          <div className="mp-cols">
            <section className="fr-card">
              <h2>Shared decks</h2>
              {decks.length === 0
                ? <p className="settings-note">{isMe ? "You haven't shared any. Use Share in a deck's ⋯ menu." : 'None shared yet.'}</p>
                : (
                  <ul className="sd-grid">
                    {decks.map((deck) => (
                      <DeckTile key={deck.id} deck={deck} owner={{ ...person, savedAt }} isMine={isMe} cardById={cardById}
                        collection={me.collection} foilCollection={me.foil} now={now} onOpen={() => onOpenDeck(deck.id)} />
                    ))}
                  </ul>
                )}
            </section>
            <section className="fr-card">
              <h2>Sets</h2>
              {progress.length === 0 ? <p className="settings-note">No cards yet.</p> : (
                <ul className="mp-sets">
                  {progress.map((s) => (
                    <li key={s.id}>
                      <span><b>{game.setLabels[s.id] ?? s.id}</b> <span className="muted">{s.owned}/{s.total} cards · {s.done} complete</span></span>
                      <span className="sd-meter" aria-hidden="true"><span style={{ width: `${(s.owned / s.total) * 100}%` }} /></span>
                      {!isMe && <span className="tc-sub">You have {mine.get(s.id)?.owned ?? 0}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          <Collection person={person} me={me} isMe={isMe} cards={cards} onOpenModal={onOpenModal} />
        </>
      )}
    </div>
  );
}
