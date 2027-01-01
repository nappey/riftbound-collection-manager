import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGame } from '../games/GameContext';
import { useSocial } from './SocialContext';
import { addPost, deletePost, listPosts, resolveSuggestion } from '../sync/cloud';
import { nodeList } from '../utils/deckBuilds';
import { applySuggestion, canSuggest, changesText, MAX_SUGGESTED, SUGGEST_ZONES, suggestionRows } from '../utils/suggestions';
import { listCounts, rowsToChanges, withChanges } from '../utils/deckView';
import { usePlace } from '../hooks/usePlace';
import CardImg from '../components/CardImg';
import DeckBoard, { BoardViewSwitch, DeckHero, EnergyCurve, SwapDiff } from '../components/DeckBoard';
import ShareDeckDialog from '../components/ShareDeckDialog';
import { rulesFor } from '../games/rules';
import { isBattlefield } from '../utils/playset';
import { ownedTotal } from '../utils/analysis';
import { timeAgo } from '../sync/timeAgo';
import OverflowMenu from '../components/OverflowMenu';
import Avatar from '../components/Avatar';
import { searcher, searchScore } from '../utils/search';

// One shared deck as a place to work on it together: its builds as pictures, and
// next to them comments and card suggestions, which can be tried on the deck. Anyone on the team can post; only
// the deck's owner can accept a suggestion, which changes their own copy.

const POLL_MS = 60 * 1000;
const NO_DRAFT = { main: {}, sideboard: {} };
const PICK_MAX = 60; // pictures in the card picker at once
const PICK_TYPES = ['Unit', 'Spell', 'Gear', 'Battlefield'];
const count = (rows, sign) => rows.reduce((n, r) => n + Math.max(0, r.fits * sign), 0);

// Cards to add, as pictures. Searching is optional: it starts with everything the deck can play.
function CardPicker({ cards, query, onQuery, type, onType, countOf, onAdd, onOpenModal }) {
  return (
    <section className="fr-card pk" aria-label="Cards to suggest">
      <div className="pk-head">
        <input type="search" value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Find a card to add…" aria-label="Find a card to suggest" />
        <div className="chip-list" role="group" aria-label="Card type">
          {[null, ...PICK_TYPES].map((t) => (
            <button key={t ?? 'all'} className={`chip${type === t ? ' active' : ''}`} aria-pressed={type === t} onClick={() => onType(t)}>{t ?? 'All'}</button>
          ))}
        </div>
      </div>
      {cards.length ? (
        <ul className="pk-tiles">
          {cards.slice(0, PICK_MAX).map((c) => {
            const main = countOf('main', c), side = countOf('sideboard', c);
            return (
              <li key={c.id} className={`pk-tile${isBattlefield(c) ? ' wide' : ''}`}>
                <button className="dk-art" onClick={() => onOpenModal(c)} aria-label={`View ${c.name}`} title={c.name}>
                  {c.media?.image_url ? <CardImg src={c.media.image_url} w={300} /> : <span className="dk-blank">{c.name}</span>}
                  {main + side > 0 && <span className="dk-n" title="Copies in this list">{main + side}</span>}
                </button>
                <span className="pk-add">
                  <button onClick={() => onAdd('main', c)} aria-label={`Add ${c.name} to the main deck`}>+ Main</button>
                  {!isBattlefield(c) && <button onClick={() => onAdd('sideboard', c)} aria-label={`Add ${c.name} to the sideboard`}>+ Side</button>}
                </span>
              </li>
            );
          })}
        </ul>
      ) : <p className="settings-note">No card this deck can play matches that.</p>}
      {cards.length > PICK_MAX && <p className="settings-note">Showing {PICK_MAX} of {cards.length}. Search or pick a type to narrow it down.</p>}
    </section>
  );
}

// Accept / Decline, for the deck's owner.
function Answers({ node, fits, busy, onAnswer }) {
  return (
    <>
      <button className="btn ok sm" disabled={busy || !fits} title={fits ? undefined : 'None of these changes fit the list any more'} onClick={() => onAnswer('accepted')}>
        Accept{node ? ` into ${node.name || 'this build'}` : ''}
      </button>
      <button className="btn sm" disabled={busy} onClick={() => onAnswer('declined')}>Decline</button>
    </>
  );
}

export default function DeckWorkspace({
  entry, me, isMine, myDeck, cardById, allCards, collection, foilCollection, onBack, onCopy, onEdit, onUpdateDeck, onOpenModal,
}) {
  const game = useGame();
  const R = game.deck;
  const social = useSocial();
  const { deck, owner } = entry;
  const nodes = useMemo(() => deck.builds?.nodes ?? [], [deck.builds]);
  const [picked, setPicked] = useState(null);
  const build = nodes.find((n) => n.id === picked) ?? nodes.find((n) => n.id === deck.builds?.activeId) ?? nodes[0] ?? null;
  const list = useMemo(() => (build ? nodeList(deck, build) : deck), [deck, build]);
  const identityCards = useMemo(
    () => (deck.legendIds?.length ? deck.legendIds : [deck.legendId]).map((id) => cardById.get(id)).filter(Boolean),
    [deck.legendIds, deck.legendId, cardById],
  );
  const rules = useMemo(() => ({ R, cardById, identityCards }), [R, cardById, identityCards]);
  const buildName = (id) => nodes.find((n) => n.id === id)?.name || null;

  const [now, setNow] = useState(() => Date.now());
  const [posts, setPosts] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(null); // post id about to be deleted
  const [body, setBody] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const [draft, setDraft] = useState(NO_DRAFT);
  const [query, setQuery] = useState('');
  const [pickType, setPickType] = useState(null);
  const [view, setView] = usePlace('shared-view', 'cards');
  const [previewId, setPreviewId] = useState(null); // the suggestion drawn on the deck
  const [linking, setLinking] = useState(false);
  const boardRef = useRef(null);
  const bodyRef = useRef(null);
  const headRef = useRef(null);
  useEffect(() => { headRef.current?.focus(); }, []);

  // A slow answer that was asked for before a newer change is dropped.
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const rows = await listPosts(owner.id, game.id, deck.id);
      if (mine === asked.current) { setPosts(rows); setLoadError(null); }
    } catch (e) {
      if (mine === asked.current) setLoadError(e);
    }
  }, [owner.id, game.id, deck.id]);
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') { setNow(Date.now()); load(); } };
    tick();
    const id = setInterval(tick, POLL_MS);
    window.addEventListener('focus', tick);
    return () => { asked.current += 1; clearInterval(id); window.removeEventListener('focus', tick); };
  }, [load]);

  async function run(fn) {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(e?.message ?? String(e)); } finally { setBusy(false); }
  }

  // ── Suggesting changes ──────────────────────────────────────
  const draftRows = suggestionRows(list, draft, rules);
  function step(zone, card, d) {
    const have = list[zone]?.[card.id] ?? 0;
    const want = (draft[zone][card.id] ?? 0) + d;
    if (have + want < 0) return;
    const next = { ...draft, [zone]: { ...draft[zone], [card.id]: want } };
    if (!want) delete next[zone][card.id];
    const rows = suggestionRows(list, next, rules);
    if (rows.length > MAX_SUGGESTED) { setError(`A suggestion can change up to ${MAX_SUGGESTED} cards.`); return; }
    if (d > 0 && rows.some((r) => r.zone === zone && r.card.id === card.id && r.fits !== r.want)) {
      setError(`No room for another ${card.name}. Cut a card first.`);
      return;
    }
    setError(null);
    setDraft(next);
  }
  const startSuggesting = () => { setPreviewId(null); setSuggesting(true); };
  const stopSuggesting = () => { setSuggesting(false); setDraft(NO_DRAFT); setQuery(''); setPickType(null); setError(null); };
  const takeBack = ({ zone, card }) => {
    setError(null);
    setDraft((d) => { const next = { ...d, [zone]: { ...d[zone] } }; delete next[zone][card.id]; return next; });
  };

  const results = useMemo(() => {
    if (!suggesting) return [];
    const matches = searcher(query);
    // One result per card: its first printing, or the one the deck already runs.
    const byPrint = new Map();
    for (const c of allCards) {
      if ((pickType && c.classification?.type !== pickType) || (matches && !matches(c.name)) || !canSuggest(c, identityCards, R)) continue;
      const key = rulesFor(c).printingKey(c);
      if (!byPrint.has(key) || list.main?.[c.id] || list.sideboard?.[c.id]) byPrint.set(key, c);
    }
    const rank = matches ? (c) => searchScore(c.name, query) : (c) => c.attributes?.energy ?? 99;
    return [...byPrint.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [query, pickType, suggesting, allCards, identityCards, R, list]);

  const canSend = suggesting ? draftRows.length > 0 : body.trim().length > 0;
  const send = () => run(async () => {
    if (suggesting && draftRows.some((r) => r.fits !== r.want)) {
      throw new Error('Some of these changes no longer fit together. Undo one that\'s marked and try again.');
    }
    const post = await addPost({
      ownerId: owner.id, gameId: game.id, deckId: deck.id, buildId: build?.id ?? null, body,
      cards: suggesting ? Object.fromEntries(SUGGEST_ZONES.filter((z) => Object.keys(draft[z]).length).map((z) => [z, draft[z]])) : null,
    });
    asked.current += 1; // a list asked for before this post wouldn't have it
    setPosts((prev) => [post, ...(prev ?? [])]);
    setBody('');
    stopSuggesting();
  });

  // ── Answering (owner) ───────────────────────────────────────
  // Works on your full deck, which has every build even if they aren't shared.
  const targetOf = (post) => {
    const own = myDeck?.builds?.nodes.filter((n) => n.kind !== 'note') ?? [];
    const node = own.find((n) => n.id === post.buildId) ?? own.find((n) => n.id === myDeck.builds.activeId) ?? null;
    return { node, list: node ? nodeList(myDeck, node) : myDeck };
  };
  const setStatus = (id, status) => {
    asked.current += 1;
    setPosts((prev) => prev?.map((p) => (p.id === id ? { ...p, status } : p)));
    social.refresh();
  };
  const answer = (post, status) => run(async () => {
    if (!(await resolveSuggestion(post.id, status))) {
      await load();
      throw new Error('This suggestion was already answered or deleted.');
    }
    if (status === 'accepted') {
      const from = nameOf(post.authorId);
      onUpdateDeck(deck.id, (d) => {
        const own = d.builds?.nodes.filter((n) => n.kind !== 'note') ?? [];
        const node = own.find((n) => n.id === post.buildId) ?? own.find((n) => n.id === d.builds.activeId) ?? null;
        const rows = suggestionRows(node ? nodeList(d, node) : d, post.cards, rules);
        const next = applySuggestion(d, node?.id ?? null, rows, `Before ${from}'s suggestion`);
        if (next === d) return d;
        return {
          ...next, updatedAt: Date.now(),
          log: [...(d.log ?? []), { ts: Date.now(), cat: 'build', text: `Accepted ${from}'s suggestion${node ? ` into ${node.name}` : ''}: ${changesText(rows)}` }].slice(-400),
        };
      });
    }
    setStatus(post.id, status);
  });
  const remove = (post) => run(async () => {
    await deletePost(post.id);
    asked.current += 1;
    setConfirming(null);
    setPosts((prev) => prev?.filter((p) => p.id !== post.id));
    social.refresh();
  });

  const person = (id) => [me, owner, ...social.members].find((m) => m?.id === id) ?? { name: 'Former member' };
  const nameOf = (id) => (id === social.userId ? 'You' : person(id).name);

  const factions = [...new Set(identityCards.flatMap((c) => R.identityFactions(c)))];
  const ownedOf = (card) => ownedTotal(card, collection, foilCollection);
  const need = Object.entries(list.main ?? {}).filter(([id, q]) => q > 0 && cardById.has(id));
  const own = {
    have: need.reduce((n, [id, q]) => n + Math.min(q, ownedOf(cardById.get(id))), 0),
    need: need.reduce((n, [, q]) => n + q, 0),
  };
  // What's drawn on the deck: your draft, or the suggestion being previewed.
  const buildOf = (p) => nodes.find((n) => n.id === p.buildId) ?? null;
  const preview = suggesting ? null : posts?.find((p) => p.id === previewId && p.status === 'open' && p.cards) ?? null;
  const previewRows = preview ? suggestionRows(list, preview.cards, rules) : null;
  const changes = suggesting ? draft : previewRows ? rowsToChanges(previewRows) : undefined;
  const before = listCounts(list, cardById);
  const draftList = suggesting ? withChanges(list, draft) : list;
  const after = listCounts(draftList, cardById);
  const pickBuild = (id) => { setPicked(id); setPreviewId(null); };
  const showPreview = (p) => {
    if (previewId === p.id) { setPreviewId(null); return; }
    const on = buildOf(p);
    if (on) setPicked(on.id);
    setPreviewId(p.id);
    // Lists stacked above the discussion (phones): go up to the deck.
    setTimeout(() => { if (boardRef.current?.getBoundingClientRect().bottom < 120) boardRef.current.scrollIntoView({ block: 'start' }); }, 0);
  };
  const openCount = posts?.filter((p) => p.cards && p.status === 'open').length ?? 0;
  const privateBuilds = isMine && !myDeck?.shareBuilds ? (myDeck?.builds?.nodes.filter((n) => n.kind !== 'note') ?? []) : [];
  const setShareBuilds = (on) => onUpdateDeck(deck.id, (d) => ({ ...d, shareBuilds: on, updatedAt: Date.now() }));

  const total = (label, from, to, max) => (
    <span className={max && to !== max ? 'off' : ''}>{label} <b>{from === to ? to : `${from} → ${to}`}</b>{max ? `/${max}` : ''}</span>
  );

  return (
    <div className="fr-page ws-page">
      <button className="btn ghost sm ws-back" onClick={onBack}>‹ Shared decks</button>
      <DeckHero title={deck.name || 'Untitled deck'} identityCards={identityCards} factions={factions} list={list} limits={{ main: R.main.max }}
        own={own} cardById={cardById} headRef={headRef}
        sub={<span className="ws-owner"><Avatar name={owner.name} src={owner.avatar} size={22} /> {isMine ? 'Your deck' : `${owner.name}'s deck`}{identityCards[0] ? ` · ${identityCards[0].name}` : ''} · edited {timeAgo(deck.updatedAt ?? owner.savedAt, now)}</span>}>
        {isMine
          ? <button className="btn primary" onClick={() => onEdit(deck.id)}>Open in deck builder</button>
          : <button className="btn primary" disabled={suggesting} onClick={startSuggesting}>Suggest changes</button>}
        <button className="btn" onClick={() => setLinking(true)} title="Make a link that shows this decklist to anyone">Get link</button>
        {!isMine && <button className="btn" onClick={() => onCopy(entry, build?.id ?? null)}>Copy to my decks</button>}
        {isMine && myDeck?.shareBuilds && nodes.length > 0 && (
          <OverflowMenu align="left" label="Sharing options" items={[{ label: 'Stop sharing builds', hint: 'Keeps the deck shared', onSelect: () => setShareBuilds(false) }]} />
        )}
      </DeckHero>

      {privateBuilds.length > 1 && (
        <div className="fr-card ws-notice">
          <p>The team only sees <b>{privateBuilds.find((n) => n.id === myDeck.builds.activeId)?.name ?? 'the loaded list'}</b>. Share your builds to get comments and suggestions on each one. Your notes stay private.</p>
          <button className="btn sm" onClick={() => setShareBuilds(true)}>Share all {privateBuilds.length} builds</button>
        </div>
      )}

      <div className="ws-grid">
        <div className="fr-main">
          {nodes.length > 1 && (
            <div className="ws-builds" role="group" aria-label="Builds">
              {nodes.map((n) => (
                <button key={n.id} className={`ws-build${n.id === build.id ? ' active' : ''}`} aria-pressed={n.id === build.id}
                  disabled={suggesting && n.id !== build.id} title={suggesting && n.id !== build.id ? 'Send or cancel your suggestion first' : undefined}
                  onClick={() => pickBuild(n.id)}>
                  {n.name || 'Untitled'}{n.kind === 'core' && <em>core</em>}
                </button>
              ))}
            </div>
          )}
          {suggesting && (
            <CardPicker cards={results} query={query} onQuery={setQuery} type={pickType} onType={setPickType}
              countOf={(z, c) => (list[z]?.[c.id] ?? 0) + (draft[z][c.id] ?? 0)} onAdd={(z, c) => step(z, c, 1)} onOpenModal={onOpenModal} />
          )}
          <section className="fr-card ws-deck" ref={boardRef}>
            {preview && (
              <div className="ws-preview" role="status">
                <Avatar name={person(preview.authorId).name} src={person(preview.authorId).avatar} size={24} />
                <span>{preview.authorId === social.userId ? 'Your' : `${nameOf(preview.authorId)}'s`} suggestion on the deck: <b className="add">{count(previewRows, 1)} in</b>, <b className="cut">{count(previewRows, -1)} out</b></span>
                {isMine && <Answers node={targetOf(preview).node} fits={previewRows.some((r) => r.fits)} busy={busy} onAnswer={(status) => answer(preview, status)} />}
                <button className="btn ghost sm" onClick={() => setPreviewId(null)}>Stop preview</button>
              </div>
            )}
            <div className="ws-deck-head">
              <p>{suggesting ? 'Use − and + under a card to cut or add copies.' : deck.description}</p>
              <BoardViewSwitch view={view} onView={setView} />
            </div>
            <DeckBoard list={list} changes={changes} cardById={cardById} view={view} championId={list.championId}
              onStep={suggesting ? step : undefined} ownedOf={ownedOf} onOpenModal={onOpenModal} />
            {!need.length && !suggesting && <p className="settings-note">This list is empty.</p>}
            {suggesting && (
              <div className="ws-bar">
                <span className={error ? 'ws-error' : ''}>{error ?? <>Main {after.main}/{R.main.max} · <b className="add">+{count(draftRows, 1)}</b> <b className="cut">−{count(draftRows, -1)}</b></>}</span>
                <button className="btn ghost sm" onClick={stopSuggesting}>Cancel</button>
                <button className="btn primary sm" disabled={!draftRows.length} onClick={() => { setError(null); bodyRef.current?.closest('section').scrollIntoView({ block: 'start' }); bodyRef.current?.focus({ preventScroll: true }); }}>Review</button>
              </div>
            )}
          </section>
        </div>

        <aside className={`fr-side${suggesting ? ' ws-side-draft' : ''}`}>
          {suggesting && (
            <section className="fr-card ws-draft">
              <h2>Your suggestion{build && nodes.length > 1 ? ` for ${build.name || 'this build'}` : ''}</h2>
              {draftRows.length
                ? <SwapDiff rows={draftRows} checked onOpenModal={onOpenModal} onUndo={takeBack} />
                : <p className="settings-note">Cards you cut or add show up here.</p>}
              <div className="ws-totals">
                {total('Main', before.main, after.main, R.main.max)}
                {(before.battlefields > 0 || after.battlefields > 0) && total('Battlefields', before.battlefields, after.battlefields, R.battlefieldTarget)}
                {(before.sideboard > 0 || after.sideboard > 0) && total('Sideboard', before.sideboard, after.sideboard)}
              </div>
              <EnergyCurve main={list.main} after={draftList.main} cardById={cardById} />
              <form className="ws-compose" onSubmit={(e) => { e.preventDefault(); if (canSend && !busy) send(); }}>
                <textarea ref={bodyRef} value={body} maxLength={1000} rows={3} onChange={(e) => setBody(e.target.value)} placeholder="Why? (optional)" aria-label="Reason for your suggestion" />
                {error && <p className="ws-error" role="alert">{error}</p>}
                <div className="ws-compose-actions">
                  <button type="button" className="btn ghost sm" onClick={stopSuggesting}>Cancel</button>
                  <button type="submit" className="btn primary sm" disabled={!canSend || busy}>Send suggestion</button>
                </div>
              </form>
            </section>
          )}
          {!suggesting && <section className="fr-card ws-talk">
            <h2>Discussion{openCount > 0 && <span className="fr-you">{openCount} open suggestion{openCount === 1 ? '' : 's'}</span>}</h2>
            {loadError?.notSetUp ? (
              <p className="settings-note">Comments and suggestions aren't switched on yet. Whoever runs the site needs to run the latest <code>supabase/schema.sql</code> in Supabase.</p>
            ) : (
              <form className="ws-compose" onSubmit={(e) => { e.preventDefault(); if (canSend && !busy) send(); }}>
                <textarea value={body} maxLength={1000} rows={3} onChange={(e) => setBody(e.target.value)}
                  placeholder={build && nodes.length > 1 ? `Comment on ${build.name || 'this build'}…` : 'Write a comment…'} aria-label="Comment" />
                <div className="ws-compose-actions">
                  <button type="submit" className="btn primary sm" disabled={!canSend || busy}>Comment</button>
                </div>
              </form>
            )}
            {error && <p className="ws-error" role="alert">{error}</p>}
            {loadError && !loadError.notSetUp && <p className="ws-error" role="alert">Couldn't load the discussion: {loadError.message}</p>}
            {!posts && !loadError && <p className="settings-note">Loading…</p>}
            {posts?.length === 0 && !loadError && <p className="settings-note">Nothing here yet. {isMine ? 'Comments and suggestions from the team show up here.' : 'Be the first to comment.'}</p>}
            <ol className="ws-posts">
              {posts?.map((p) => {
                const open = p.status === 'open';
                const target = isMine && p.cards ? targetOf(p) : null;
                const on = buildOf(p);
                const rows = p.cards ? suggestionRows(target?.list ?? (on ? nodeList(deck, on) : deck), p.cards, rules) : null;
                const fits = rows?.some((r) => r.fits);
                const canDelete = isMine || p.authorId === social.userId;
                return (
                  <li key={p.id} className={`ws-post${preview?.id === p.id ? ' previewing' : ''}`}>
                    <Avatar name={person(p.authorId).name} src={person(p.authorId).avatar} size={28} />
                    <div className="ws-post-body">
                      <div className="ws-post-head">
                        <b>{nameOf(p.authorId)}</b>
                        <span className="muted">{timeAgo(p.at, now)}</span>
                        {on && nodes.length > 1 && <button className="ws-on" onClick={() => pickBuild(on.id)} title="Show this build">{buildName(p.buildId) || 'Untitled'}</button>}
                        {p.cards && !open && <span className={`ws-status ${p.status}`}>{p.status === 'accepted' ? 'Accepted' : 'Declined'}</span>}
                      </div>
                      {p.body && <p className="ws-text">{p.body}</p>}
                      {rows && (rows.length
                        ? <div className={open ? '' : 'ws-done'}><SwapDiff rows={rows} checked={open} onOpenModal={onOpenModal} /></div>
                        : <p className="settings-note">These cards aren't in your card list.</p>)}
                      <div className="ws-post-actions">
                        {p.cards && open && fits && (
                          <button className={`btn sm${preview?.id === p.id ? ' active' : ''}`} aria-pressed={preview?.id === p.id} onClick={() => showPreview(p)}>
                            {preview?.id === p.id ? 'Stop preview' : 'Preview on deck'}
                          </button>
                        )}
                        {isMine && p.cards && open && <Answers node={target.node} fits={fits} busy={busy} onAnswer={(status) => answer(p, status)} />}
                        {isMine && p.status === 'declined' && <button className="btn-link" disabled={busy} onClick={() => answer(p, 'open')}>Reopen</button>}
                        {canDelete && (confirming === p.id ? (
                          <>
                            <button className="btn danger sm" disabled={busy} onClick={() => remove(p)}>Delete for everyone</button>
                            <button className="btn-link" onClick={() => setConfirming(null)}>Keep</button>
                          </>
                        ) : <button className="btn-link ws-delete" onClick={() => setConfirming(p.id)}>Delete</button>)}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>}
        </aside>
      </div>
      {linking && (
        <ShareDeckDialog gameId={game.id} identityIds={identityCards.map((c) => c.id)} bonusLegendIds={deck.bonusLegendIds ?? []} onClose={() => setLinking(false)}
          lists={[{ id: 'shown', label: build?.name || 'This list', name: build && nodes.length > 1 ? `${deck.name || 'Untitled deck'}: ${build.name || 'Untitled'}` : deck.name || 'Untitled deck', list }]} />
      )}
    </div>
  );
}
