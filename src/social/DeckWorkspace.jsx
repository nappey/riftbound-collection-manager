import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGame } from '../games/GameContext';
import { useSocial } from './SocialContext';
import { addPost, deletePost, listPosts, resolveSuggestion } from '../sync/cloud';
import { nodeList } from '../utils/deckBuilds';
import { applySuggestion, canSuggest, changesText, MAX_SUGGESTED, SUGGEST_ZONES, suggestionRows } from '../utils/suggestions';
import { rulesFor } from '../games/rules';
import { isBattlefield } from '../utils/playset';
import { ownedTotal } from '../utils/analysis';
import { timeAgo } from '../sync/timeAgo';
import OverflowMenu from '../components/OverflowMenu';
import Avatar from '../components/Avatar';
import { searcher, searchScore } from '../utils/search';

// One shared deck as a place to work on it together: its builds and lists, and
// next to them comments and card suggestions. Anyone on the team can post; only
// the deck's owner can accept a suggestion, which changes their own copy.

const POLL_MS = 60 * 1000;
const NO_DRAFT = { main: {}, sideboard: {} };
const sum = (m) => Object.values(m ?? {}).reduce((s, n) => s + (n > 0 ? n : 0), 0);

const TYPE_ORDER = ['Champion', 'Unit', 'Spell', 'Gear', 'Battlefield'];
function groupByType(map, cardById) {
  const groups = new Map();
  for (const [id, qty] of Object.entries(map)) {
    const card = cardById.get(id);
    if (!card) continue;
    const t = card.classification?.supertype === 'Champion' ? 'Champion' : card.classification?.type ?? 'Other';
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push({ card, qty });
  }
  const rank = (t) => (TYPE_ORDER.indexOf(t) + 1 || 99);
  return [...groups.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]))
    .map(([type, rows]) => [type, rows.sort((a, b) => (a.card.attributes?.energy ?? 0) - (b.card.attributes?.energy ?? 0) || a.card.name.localeCompare(b.card.name))]);
}

// "+2 Card" chips. `checked`: show what no longer fits the list as it is now.
function Changes({ rows, checked, onOpenModal }) {
  return (
    <span className="ws-changes">
      {rows.map(({ zone, card, want, fits }) => {
        const gone = checked && fits !== want;
        return (
          <button key={`${zone}-${card.id}`} className={`ws-change ${want > 0 ? 'add' : 'cut'}${gone && !fits ? ' gone' : ''}`} onClick={() => onOpenModal(card)}
            title={gone ? (fits ? `Only ${Math.abs(fits)} still fit${Math.abs(fits) === 1 ? 's' : ''}` : 'No longer fits this list') : `View ${card.name}`}>
            <b>{want > 0 ? '+' : '−'}{Math.abs(want)}</b> {card.name}{zone === 'sideboard' && <em> sideboard</em>}
          </button>
        );
      })}
    </span>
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
  const stopSuggesting = () => { setSuggesting(false); setDraft(NO_DRAFT); setQuery(''); setError(null); };

  const results = useMemo(() => {
    const matches = searcher(query);
    if (!suggesting || !matches || query.trim().length < 2) return [];
    // One result per card: its first printing, or the one the deck already runs.
    const byPrint = new Map();
    for (const c of allCards) {
      if (!matches(c.name) || !canSuggest(c, identityCards, R)) continue;
      const key = rulesFor(c).printingKey(c);
      if (!byPrint.has(key) || list.main?.[c.id] || list.sideboard?.[c.id]) byPrint.set(key, c);
    }
    return [...byPrint.values()]
      .sort((a, b) => searchScore(a.name, query) - searchScore(b.name, query) || a.name.localeCompare(b.name)).slice(0, 8);
  }, [query, suggesting, allCards, identityCards, R, list]);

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

  const legend = identityCards[0];
  const mainCount = (m) => Object.entries(m ?? {}).reduce((n, [id, q]) => (cardById.get(id) && isBattlefield(cardById.get(id)) ? n : n + q), 0);
  const need = Object.entries(list.main ?? {}).filter(([id, q]) => q > 0 && cardById.has(id));
  const have = need.reduce((n, [id, q]) => n + Math.min(q, ownedTotal(cardById.get(id), collection, foilCollection)), 0);
  const openCount = posts?.filter((p) => p.cards && p.status === 'open').length ?? 0;
  const privateBuilds = isMine && !myDeck?.shareBuilds ? (myDeck?.builds?.nodes.filter((n) => n.kind !== 'note') ?? []) : [];
  const setShareBuilds = (on) => onUpdateDeck(deck.id, (d) => ({ ...d, shareBuilds: on, updatedAt: Date.now() }));

  const zone = (title, key, editable) => {
    const map = { ...list[key] };
    if (suggesting && editable) for (const id of Object.keys(draft[key])) map[id] ??= 0; // cards being added
    const rows = Object.entries(map).filter(([, q]) => q > 0 || (suggesting && editable));
    if (!rows.length && !(suggesting && editable)) return null;
    const delta = suggesting && editable ? Object.values(draft[key]).reduce((a, b) => a + b, 0) : 0;
    const count = key === 'main' ? mainCount(list.main) : sum(list[key]);
    const battle = key === 'main' ? sum(list.main) - count : 0;
    return (
      <section className="sd-section" key={key}>
        <h3>{title} <span className="muted">{count}{battle ? ` + ${battle} battlefield${battle === 1 ? '' : 's'}` : ''}{delta ? ` (${delta > 0 ? '+' : '−'}${Math.abs(delta)})` : ''}</span></h3>
        {!rows.length && <p className="settings-note">Empty</p>}
        {groupByType(Object.fromEntries(rows), cardById).map(([type, cards]) => (
          <div key={type} className="sd-group">
            <h4>{type} <span className="muted">{cards.reduce((s, r) => s + r.qty, 0)}</span></h4>
            <ul>
              {cards.map(({ card, qty }) => {
                const own = ownedTotal(card, collection, foilCollection);
                const short = key === 'main' ? Math.max(0, qty - own) : 0;
                const d = suggesting && editable ? draft[key][card.id] ?? 0 : 0;
                return (
                  <li key={card.id} className={`${short ? 'short' : ''}${d ? (d > 0 ? ' ws-adding' : ' ws-cutting') : ''}`}>
                    <span className="sd-qty">{qty + d}</span>
                    <button className="fr-link" onClick={() => onOpenModal(card)}>{card.name}</button>
                    {d !== 0 && <b className="ws-delta">{d > 0 ? '+' : '−'}{Math.abs(d)}</b>}
                    {suggesting && editable ? (
                      <span className="ws-step">
                        <button onClick={() => step(key, card, -1)} disabled={qty + d <= 0} aria-label={`Suggest one fewer ${card.name}`}>−</button>
                        <button onClick={() => step(key, card, 1)} aria-label={`Suggest one more ${card.name}`}>+</button>
                      </span>
                    ) : short > 0 && <span className="sd-need" title={`You own ${own}`}>need {short}</span>}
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
    <div className="fr-page ws-page">
      <button className="btn ghost sm ws-back" onClick={onBack}>‹ Shared decks</button>
      <div className="fr-head">
        <div>
          <h1 ref={headRef} tabIndex={-1}>{deck.name || 'Untitled deck'}</h1>
          <p className="muted ws-owner">
            <Avatar name={owner.name} src={owner.avatar} size={20} /> {isMine ? 'Your deck' : `${owner.name}'s deck`}{legend ? ` · ${legend.name}` : ''} · edited {timeAgo(deck.updatedAt ?? owner.savedAt, now)}
          </p>
        </div>
        <div className="fr-head-actions">
          {isMine ? (
            <>
              <button className="btn primary" onClick={() => onEdit(deck.id)}>Open in deck builder</button>
              {myDeck?.shareBuilds && nodes.length > 0 && (
                <OverflowMenu label="Sharing options" items={[{ label: 'Stop sharing builds', hint: 'Keeps the deck shared', onSelect: () => setShareBuilds(false) }]} />
              )}
            </>
          ) : (
            <>
              {!suggesting && <button className="btn primary" onClick={() => setSuggesting(true)}>Suggest changes</button>}
              <button className="btn" onClick={() => onCopy(entry, build?.id ?? null)}>Copy to my decks</button>
            </>
          )}
        </div>
      </div>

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
                  onClick={() => setPicked(n.id)}>
                  {n.name || 'Untitled'}{n.kind === 'core' && <em>core</em>}
                </button>
              ))}
            </div>
          )}
          <section className="fr-card">
            {suggesting && (
              <div className="ws-search">
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Add a card by name…" aria-label="Find a card to suggest" />
                {query.trim().length >= 2 && (
                  <ul>
                    {results.map((c) => (
                      <li key={c.id}>
                        <button className="fr-link" onClick={() => onOpenModal(c)}>{c.name}</button>
                        <button className="btn sm" onClick={() => step('main', c, 1)} aria-label={`Add ${c.name} to the main deck`}>+ Main</button>
                        {!isBattlefield(c) && <button className="btn sm" onClick={() => step('sideboard', c, 1)} aria-label={`Add ${c.name} to the sideboard`}>+ Side</button>}
                      </li>
                    ))}
                    {!results.length && <li className="settings-note">No card this deck can play matches that.</li>}
                  </ul>
                )}
              </div>
            )}
            {deck.description && !suggesting && <p className="sd-desc">{deck.description}</p>}
            {!suggesting && need.length > 0 && <p className="settings-note ws-own">You own {have} of {sum(list.main)} cards in the main list.</p>}
            <div className="sd-lists ws-lists">
              {zone('Main deck', 'main', true)}
              {zone('Sideboard', 'sideboard', true)}
              {!suggesting && zone('Bench', 'bench', false)}
            </div>
            {suggesting && (
              <div className="ws-bar">
                <span className={error ? 'ws-error' : ''}>{error ?? `${draftRows.length} card${draftRows.length === 1 ? '' : 's'} changed`}</span>
                <button className="btn ghost sm" onClick={stopSuggesting}>Cancel</button>
                <button className="btn primary sm" disabled={!draftRows.length} onClick={() => { setError(null); bodyRef.current?.focus(); }}>Review</button>
              </div>
            )}
            {!sum(list.main) && !suggesting && <p className="settings-note">This list is empty.</p>}
          </section>
        </div>

        <aside className="fr-side">
          <section className="fr-card ws-talk">
            <h2>Discussion{openCount > 0 && <span className="fr-you">{openCount} open suggestion{openCount === 1 ? '' : 's'}</span>}</h2>
            {loadError?.notSetUp ? (
              <p className="settings-note">Comments and suggestions aren't switched on yet. Whoever runs the site needs to run the latest <code>supabase/schema.sql</code> in Supabase.</p>
            ) : (
              <form className="ws-compose" onSubmit={(e) => { e.preventDefault(); if (canSend && !busy) send(); }}>
                {suggesting && (draftRows.length
                  ? <Changes rows={draftRows} checked onOpenModal={onOpenModal} />
                  : <p className="settings-note">Use − and + on the list, or search for a card to add.</p>)}
                <textarea ref={bodyRef} value={body} maxLength={1000} rows={3} onChange={(e) => setBody(e.target.value)}
                  placeholder={suggesting ? 'Why? (optional)' : build && nodes.length > 1 ? `Comment on ${build.name || 'this build'}…` : 'Write a comment…'}
                  aria-label={suggesting ? 'Reason for your suggestion' : 'Comment'} />
                <div className="ws-compose-actions">
                  {suggesting && <button type="button" className="btn ghost sm" onClick={stopSuggesting}>Cancel</button>}
                  <button type="submit" className="btn primary sm" disabled={!canSend || busy}>{suggesting ? 'Send suggestion' : 'Comment'}</button>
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
                const on = nodes.find((n) => n.id === p.buildId);
                const rows = p.cards ? suggestionRows(target?.list ?? (on ? nodeList(deck, on) : deck), p.cards, rules) : null;
                const fits = rows?.some((r) => r.fits);
                const canDelete = isMine || p.authorId === social.userId;
                return (
                  <li key={p.id} className="ws-post">
                    <Avatar name={person(p.authorId).name} src={person(p.authorId).avatar} size={28} />
                    <div className="ws-post-body">
                      <div className="ws-post-head">
                        <b>{nameOf(p.authorId)}</b>
                        <span className="muted">{timeAgo(p.at, now)}</span>
                        {on && nodes.length > 1 && <button className="ws-on" disabled={suggesting} onClick={() => setPicked(on.id)} title="Show this build">{buildName(p.buildId) || 'Untitled'}</button>}
                        {p.cards && !open && <span className={`ws-status ${p.status}`}>{p.status === 'accepted' ? 'Accepted' : 'Declined'}</span>}
                      </div>
                      {rows && (rows.length
                        ? <Changes rows={rows} checked={open} onOpenModal={onOpenModal} />
                        : <p className="settings-note">These cards aren't in your card list.</p>)}
                      {p.body && <p className="ws-text">{p.body}</p>}
                      <div className="ws-post-actions">
                        {isMine && p.cards && open && (
                          <>
                            <button className="btn ok sm" disabled={busy || !fits} title={fits ? undefined : 'None of these changes fit the list any more'} onClick={() => answer(p, 'accepted')}>
                              Accept{target.node ? ` into ${target.node.name || 'this build'}` : ''}
                            </button>
                            <button className="btn sm" disabled={busy} onClick={() => answer(p, 'declined')}>Decline</button>
                          </>
                        )}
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
          </section>
        </aside>
      </div>
    </div>
  );
}
