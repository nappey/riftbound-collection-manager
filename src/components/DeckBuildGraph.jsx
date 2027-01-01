import CardImg from './CardImg';
import { useMemo, useRef, useState } from 'react';
import DraftInput from './DraftInput';
import OverflowMenu from './OverflowMenu';
import ContextMenu from './ContextMenu';
import { useIsMobile, MOBILE_QUERY } from '../hooks/useIsMobile';
import {
  NODE_W, NODE_H, buildUid, nodeList, countZone, countMain, diffLists, missingCore,
  descendantsOf, spotBelow, arrange, adjustNodeCard, STATUSES, snapshotZones, coreSuggestions, treeInsights, treeText, cardWinRates,
  withVersion, setNodeList, mergeBuilds, tagHue, allTags, isCoreTag, promoteToCore } from '../utils/deckBuilds';
import { searcher } from '../utils/search';
import { addResult, recordText, winPct } from '../utils/matchups';

const KIND_LABEL = { core: 'Core', build: 'Build', note: 'Note' };
const ZOOMS = [0.5, 0.65, 0.8, 1, 1.15];
const THUMBS = 5;

// The deck's builds as a graph: a core package, variations branching off it
// (or off each other — a node can have several parents), and free notes.
// Nodes drag to arrange; the inspector edits the selected one and shows what
// it swaps in and out against any other node.
export default function DeckBuildGraph({
  deck, cardById, artOf, costOf, capOf, searchCards, decklistFor, R, mutateDeck, onLoad, onGoBuild, onOpenModal, onStart, onPlaytest, needOf, fmtMoney, onShare, onOpenOnline, onExportImage,
}) {
  const builds = deck.builds;
  const nodes = useMemo(() => builds?.nodes ?? [], [builds]);
  const [selId, setSelId] = useState(null);
  const [imgBusy, setImgBusy] = useState(false);
  const [zoomIx, setZoomIx] = useState(3);
  const [dragPos, setDragPos] = useState(null);
  const [compareTo, setCompareTo] = useState({}); // nodeId → nodeId to diff against
  const [findQ, setFindQ] = useState('');          // "which builds play…?"
  const [addSearch, setAddSearch] = useState({ id: null, q: '' }); // panel: add-a-card search, per node
  const [undo, setUndo] = useState(null);          // { label, builds } after a delete
  const [spot, setSpot] = useState(null);          // hovered suggestion: { id, nodeIds }
  // Phones: the suggestions panel starts folded so the tree gets the screen.
  const [sugOpen, setSugOpen] = useState(() => typeof window === 'undefined' || !window.matchMedia(MOBILE_QUERY).matches);
  const isMobile = useIsMobile();
  const [copied, setCopied] = useState(null);      // which copy button just worked
  const [tagFilter, setTagFilter] = useState(null); // toolbar: only show nodes with this tag
  const [tagDraft, setTagDraft] = useState({ id: null, q: '' }); // panel: new-tag input, per node
  const [verOpen, setVerOpen] = useState(null);    // version id whose changes are shown
  const [mergeInto, setMergeInto] = useState({});  // nodeId → target id
  const [menu, setMenu] = useState(null);          // right-click: { x, y, id | null, at }
  const dragRef = useRef(null);
  const scrollRef = useRef(null);
  const undoTimer = useRef(null);
  const zoom = ZOOMS[zoomIx];

  const byId = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);
  const core = nodes.find(n => n.kind === 'core') ?? null;
  const lists = useMemo(() => new Map(nodes.map(n => [n.id, nodeList(deck, n)])), [deck, nodes]);
  const sel = selId ? byId.get(selId) ?? null : null;
  const tagsAll = useMemo(() => allTags(nodes), [nodes]);
  const tagOn = tagFilter && tagsAll.includes(tagFilter) ? tagFilter : null;

  // Find a card across builds: every card in any list whose name matches.
  const found = useMemo(() => {
    const matches = searcher(findQ);
    if (!matches) return null;
    const ids = new Set();
    for (const L of lists.values()) {
      if (!L) continue;
      for (const id of [...Object.keys(L.main), ...Object.keys(L.sideboard || {})]) {
        if (matches(cardById.get(id)?.name)) ids.add(id);
      }
    }
    const per = new Map();
    for (const [nid, L] of lists) {
      if (!L) continue;
      let main = 0, sb = 0;
      for (const id of ids) { main += L.main[id] ?? 0; sb += L.sideboard?.[id] ?? 0; }
      if (main || sb) per.set(nid, { main, sb });
    }
    return { ids, per };
  }, [findQ, lists, cardById]);

  // Cards the builds keep agreeing on (or keep cutting) — candidates for the core.
  const sugg = useMemo(
    () => (builds ? coreSuggestions(nodes, lists, { ignored: builds.ignored ?? [] }) : null),
    [builds, nodes, lists],
  );
  // Win–loss per node, from matches logged while it was loaded.
  const records = useMemo(() => {
    const m = new Map();
    for (const x of deck.matches ?? []) {
      if (!x.buildId) continue;
      const r = m.get(x.buildId) ?? { w: 0, l: 0, d: 0 };
      m.set(x.buildId, addResult(r, x.result));
    }
    for (const r of m.values()) r.pct = winPct(r) ?? 50; // only draws so far
    return m;
  }, [deck.matches]);
  // Cards whose builds win noticeably more (or less) than builds without them.
  const winners = useMemo(
    () => (builds ? cardWinRates(nodes, lists, deck.matches) : []),
    [builds, nodes, lists, deck.matches],
  );
  const insights = useMemo(
    () => (builds ? treeInsights(nodes, lists, { mainMax: R.main.max, records, count: (m) => countMain(m, cardById) }) : []),
    [builds, nodes, lists, R.main.max, records, cardById],
  );
  // Hovering a suggestion highlights the builds behind it, like a search.
  const spotHits = useMemo(() => {
    if (!spot) return null;
    const per = new Map();
    for (const nid of spot.nodeIds) {
      const L = lists.get(nid);
      if (L) per.set(nid, spot.id ? { main: L.main[spot.id] ?? 0, sb: L.sideboard?.[spot.id] ?? 0 } : { main: null });
    }
    return { per };
  }, [spot, lists]);
  const highlight = spotHits ?? found;

  if (!builds) {
    return (
      <div className="bg-empty">
        <div className="bg-empty-art" aria-hidden="true">
          <span className="core">Core</span><i /><span>Aggro</span><span>Control</span>
        </div>
        <h3>Build around a core</h3>
        <p>
          Pick the cards every version of this deck plays — the <b>core package</b> — then branch
          variations off it: a wide build, a tall build, a tech list for a matchup. Each build keeps
          its own main deck and sideboard, and you can hot-swap any of them into the builder.
        </p>
        <p className="bg-empty-sub">
          The core starts as the cards you've tagged <b>core</b> (or the whole main deck if none are),
          and your current list becomes the first build.
        </p>
        <button className="btn primary" onClick={onStart}>Start a build tree</button>
      </div>
    );
  }

  const setNodes = (fn) => mutateDeck(d => ({ ...d, builds: { ...d.builds, nodes: fn(d.builds.nodes, d) } }));
  const patchNode = (id, patch) => setNodes(ns => ns.map(n => (n.id === id ? { ...n, ...patch } : n)));
  const capFor = (id) => { const c = cardById.get(id); return c && capOf ? capOf(c) : 3; };
  const editCard = (nodeId, zone, id, delta) => mutateDeck(d => adjustNodeCard(d, nodeId, zone, id, delta, capFor(id)));
  // Matches logged while a build was loaded count toward its record.
  const recordOf = (id) => records.get(id) ?? null;
  async function copyText(key, text) {
    try { await navigator.clipboard.writeText(text); } catch { return; }
    setCopied(key);
    setTimeout(() => setCopied(c => (c === key ? null : c)), 1800);
  }
  const nameOf = (id) => cardById.get(id)?.name ?? id;
  const exportTree = () => treeText(nodes, lists, {
    deckName: deck.name, decklistFor, nameOf, records,
    statusLabel: Object.fromEntries(STATUSES.map(x => [x.id, x.label])),
  });
  async function exportMap() {
    if (!onExportImage || imgBusy) return;
    setImgBusy(true);
    try {
      await onExportImage({ nodes, lists, records, activeId: builds?.activeId ?? null, statusLabel: Object.fromEntries(STATUSES.map(x => [x.id, x.label])) });
    } catch (err) {
      console.error('Build map export failed', err);
    } finally {
      setImgBusy(false);
    }
  }
  function downloadTree() {
    const blob = new Blob([exportTree()], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(deck.name || 'deck').replace(/[\\/:*?"<>|]+/g, '').trim() || 'deck'} - builds.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function changesText(node) {
    const parent = node.parents?.map(id => byId.get(id)).find(p => p && p.kind !== 'note');
    if (!parent) return '';
    const d = diffLists(lists.get(parent.id), lists.get(node.id));
    const out = [`${node.name} vs ${parent.name}`];
    for (const [z, label] of [['main', ''], ['sideboard', ' (SB)']]) {
      for (const [id, q] of d[z].adds) out.push(`+${q} ${nameOf(id)}${label}`);
      for (const [id, q] of d[z].cuts) out.push(`-${q} ${nameOf(id)}${label}`);
    }
    return out.length > 1 ? out.join('\n') : `${out[0]}: no changes`;
  }
  // `extra` (merge only) also restores matches, siding plans and the loaded zones.
  function offerUndo(label, prevBuilds, extra = null) {
    clearTimeout(undoTimer.current);
    setUndo({ label, builds: prevBuilds, extra });
    undoTimer.current = setTimeout(() => setUndo(null), 7000);
  }
  function runUndo() {
    if (!undo) return;
    const prev = undo.builds;
    // Back to loaded too, unless another build was loaded since.
    const x = undo.extra;
    mutateDeck(d => (x
      ? { ...d, ...x.zones, matches: x.matches, siding: x.siding, builds: prev }
      : { ...d, builds: { ...prev, activeId: d.builds?.activeId ?? prev.activeId ?? null } }));
    clearTimeout(undoTimer.current);
    setUndo(null);
  }
  // Zoom out (or in) so the whole tree fits, then scroll to it.
  function fitView() {
    const el = scrollRef.current;
    if (!el || !nodes.length) return;
    const minX = Math.min(...nodes.map(n => n.x)), minY = Math.min(...nodes.map(n => n.y));
    const maxX = Math.max(...nodes.map(n => n.x + NODE_W)), maxY = Math.max(...nodes.map(n => n.y + NODE_H));
    const fit = Math.min((el.clientWidth - 48) / (maxX - minX), (el.clientHeight - 48) / (maxY - minY));
    let ix = 0;
    ZOOMS.forEach((z, i) => { if (z <= fit) ix = i; });
    setZoomIx(ix);
    const z = ZOOMS[ix];
    requestAnimationFrame(() => el.scrollTo({ left: Math.max(0, minX * z - 24), top: Math.max(0, minY * z - 24), behavior: 'smooth' }));
  }
  function onKeyDown(e) {
    if (e.target.closest('input, textarea, select')) return;
    if (e.key === 'Escape' && selId) { setSelId(null); e.preventDefault(); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel && sel.kind !== 'core') { removeNode(sel); e.preventDefault(); }
  }

  function branchFrom(parent, load = true) {
    const id = buildUid();
    const siblings = nodes.filter(n => n.kind === 'build').length;
    mutateDeck(d => {
      const ns = d.builds.nodes;
      const p = ns.find(n => n.id === parent.id);
      const at = spotBelow(ns, p);
      const node = { id, kind: 'build', name: `Build ${siblings + 1}`, notes: '', parents: [p.id], ...at, list: nodeList(d, p) };
      return { ...d, builds: { ...d.builds, nodes: [...ns, node] } };
    });
    setSelId(id);
    if (load) onLoad(id, true);
  }
  // opts.anchor: the node it hangs off; opts.at: a spot on the canvas.
  function addNote(opts = {}) {
    const id = buildUid();
    const anchor = opts.anchor ?? (opts.at ? null : sel ?? core);
    setNodes(ns => {
      const a = ns.find(n => n.id === anchor?.id);
      const at = opts.at ?? (a ? { x: a.x + NODE_W + 48, y: a.y } : spotBelow(ns, null));
      return [...ns, { id, kind: 'note', name: 'Note', notes: '', parents: a ? [a.id] : [], ...at }];
    });
    setSelId(id);
  }
  function removeNode(node) {
    // The loaded node's real list is in the deck's zones — keep that in the undo copy.
    const keep = builds.activeId === node.id
      ? { ...builds, nodes: builds.nodes.map(n => (n.id === node.id ? { ...n, list: snapshotZones(deck) } : n)) }
      : builds;
    offerUndo(`Deleted ${node.name || KIND_LABEL[node.kind].toLowerCase()}`, keep);
    mutateDeck(d => {
      const ns = d.builds.nodes
        .filter(n => n.id !== node.id)
        // Children of a removed node hang off its parents instead.
        .map(n => (n.parents?.includes(node.id)
          ? { ...n, parents: [...new Set([...n.parents.filter(p => p !== node.id), ...(node.parents ?? [])])] }
          : n));
      return { ...d, builds: { ...d.builds, nodes: ns, activeId: d.builds.activeId === node.id ? null : d.builds.activeId } };
    });
    setSelId(null);
  }
  function toggleParent(node, pid) {
    const has = node.parents?.includes(pid);
    patchNode(node.id, { parents: has ? node.parents.filter(p => p !== pid) : [...(node.parents ?? []), pid] });
  }

  function duplicateNode(node) {
    const id = buildUid();
    mutateDeck(d => {
      const ns = d.builds.nodes;
      const src = ns.find(n => n.id === node.id);
      if (!src) return d;
      const at = spotBelow(ns, ns.find(n => n.id === src.parents?.[0]) ?? src);
      const copy = {
        id, kind: 'build', name: `${src.name || 'Build'} copy`, notes: src.notes ?? '', parents: [...(src.parents ?? [])],
        tags: src.tags ? [...src.tags] : undefined, status: src.status ?? null, ...at, list: nodeList(d, src),
      };
      return { ...d, builds: { ...d.builds, nodes: [...ns, copy] } };
    });
    setSelId(id);
  }
  function renameNode(node) {
    setSelId(node.id);
    // The name field lives in the details panel; focus it once it has rendered.
    setTimeout(() => {
      const el = document.querySelector('.bg-inspector .bg-insp-name');
      el?.focus();
      el?.select?.();
    }, 60);
  }

  // ── right-click menus ──
  function openMenu(e, node) {
    e.preventDefault();
    e.stopPropagation();
    let { clientX: x, clientY: y } = e;
    // Keyboard (Menu key / Shift+F10) fires with no pointer position.
    if (!x && !y) {
      const r = e.currentTarget.getBoundingClientRect();
      x = r.left + 24;
      y = r.top + 24;
    }
    let at = null;
    if (!node) {
      const plane = scrollRef.current?.querySelector('.bg-plane')?.getBoundingClientRect();
      if (plane) at = { x: Math.max(0, Math.round((x - plane.left) / zoom)), y: Math.max(0, Math.round((y - plane.top) / zoom)) };
    }
    setMenu({ x, y, id: node?.id ?? null, at });
  }
  function nodeMenuItems(n) {
    if (n.kind === 'note') {
      return [
        { label: 'Edit note', onSelect: () => setSelId(n.id) },
        { label: 'Rename…', onSelect: () => renameNode(n) },
        'divider',
        { label: 'Delete note', hint: 'Del', danger: true, onSelect: () => removeNode(n) },
      ];
    }
    const active = builds.activeId === n.id;
    const L = lists.get(n.id);
    const isBuild = n.kind === 'build';
    const hasParent = isBuild && n.parents?.some(id => byId.get(id)?.kind !== 'note');
    return [
      active
        ? { label: 'Edit cards in Build', onSelect: () => onGoBuild?.() }
        : { label: 'Load into builder', hint: 'Double-click', onSelect: () => onLoad(n.id) },
      { label: 'Open details', onSelect: () => setSelId(n.id) },
      'divider',
      { label: 'Branch from here', onSelect: () => branchFrom(n) },
      isBuild && { label: 'Duplicate', onSelect: () => duplicateNode(n) },
      { label: 'Add note', onSelect: () => addNote({ anchor: n }) },
      { label: 'Rename…', onSelect: () => renameNode(n) },
      isBuild && {
        heading: 'Status',
        choices: STATUSES.map(st => ({
          label: st.label, checked: n.status === st.id, className: `s-${st.id}`,
          onSelect: () => patchNode(n.id, { status: n.status === st.id ? null : st.id }),
        })),
      },
      isBuild && 'divider',
      isBuild && { label: 'Make this the core', onSelect: () => mutateDeck(d => ({ ...d, builds: promoteToCore(d.builds, n.id) })) },
      'divider',
      { label: 'Copy decklist', onSelect: () => copyText(`list-${n.id}`, decklistFor(L)) },
      hasParent && { label: 'Copy changes', hint: 'vs parent', onSelect: () => copyText(`chg-${n.id}`, changesText(n)) },
      onPlaytest && { label: 'Playtest', onSelect: () => onPlaytest(L, n.name) },
      onOpenOnline && { label: R.openOnline?.label ?? 'Open online', hint: '↗', onSelect: () => onOpenOnline(L, n.name) },
      onShare && { label: 'Get link', onSelect: () => onShare(L, n.name, n.notes) },
      { label: 'Save version now', onSelect: () => saveVersion(n, new Date().toLocaleDateString()) },
      !(n.kind === 'core') && 'divider',
      n.kind !== 'core' && { label: `Delete ${n.kind}`, hint: 'Del', danger: true, onSelect: () => removeNode(n) },
    ];
  }
  function canvasMenuItems(at) {
    return [
      { label: 'New build from core', disabled: !core, onSelect: () => core && branchFrom(core) },
      { label: at ? 'Add note here' : 'Add note', onSelect: () => addNote(at ? { at } : {}) },
      !isMobile && 'divider',
      !isMobile && { label: 'Tidy layout', onSelect: () => setNodes(ns => arrange(ns)) },
      !isMobile && { label: 'Fit tree in view', onSelect: fitView },
      'divider',
      { label: 'Copy build tree', onSelect: () => copyText('tree', exportTree()) },
      { label: 'Download .txt', onSelect: downloadTree },
      onExportImage && { label: 'Download image', disabled: imgBusy, onSelect: exportMap },
    ];
  }
  function renderMenu() {
    if (!menu) return null;
    const node = menu.id ? byId.get(menu.id) : null;
    if (menu.id && !node) return null;
    return (
      <ContextMenu
        x={menu.x}
        y={menu.y}
        label={node ? `Actions for ${node.name || KIND_LABEL[node.kind]}` : 'Build tree actions'}
        items={node ? nodeMenuItems(node) : canvasMenuItems(menu.at)}
        onClose={() => setMenu(null)}
      />
    );
  }

  // ── dragging ──
  const posOf = (n) => (dragPos?.id === n.id ? dragPos : n);
  function onPointerDown(e, n) {
    if (e.button !== 0 || e.target.closest('button, input, textarea, select')) return;
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* no live pointer (synthetic event) */ }
    dragRef.current = { id: n.id, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, moved: false };
  }
  function onPointerMove(e) {
    const r = dragRef.current;
    if (!r) return;
    const dx = (e.clientX - r.sx) / zoom, dy = (e.clientY - r.sy) / zoom;
    if (!r.moved && Math.hypot(dx, dy) < 4) return;
    r.moved = true;
    setDragPos({ id: r.id, x: Math.max(0, Math.round(r.ox + dx)), y: Math.max(0, Math.round(r.oy + dy)) });
  }
  function onPointerUp() {
    const r = dragRef.current;
    dragRef.current = null;
    if (!r) return;
    if (r.moved && dragPos) patchNode(r.id, { x: dragPos.x, y: dragPos.y });
    else setSelId(r.id);
    setDragPos(null);
  }

  const planeW = Math.max(900, ...nodes.map(n => posOf(n).x + NODE_W + 240));
  const planeH = Math.max(560, ...nodes.map(n => posOf(n).y + NODE_H + 200));

  const sumOf = (pairs) => pairs.reduce((s, [, q]) => s + q, 0);
  const thumbsFor = (n) => {
    const L = lists.get(n.id);
    if (!L) return { label: '', ids: [] };
    const parent = n.parents?.map(id => byId.get(id)).find(p => p && p.kind !== 'note');
    if (n.kind === 'build' && parent) {
      const dm = diffLists(lists.get(parent.id), L).main;
      if (dm.adds.length) return { label: `Swaps in vs ${parent.name}`, ids: dm.adds.map(([id]) => id) };
    }
    return { label: n.kind === 'core' ? 'Core cards' : 'Main deck', ids: Object.keys(L.main) };
  };

  function thumb(id, key = id, qty) {
    const card = cardById.get(id);
    if (!card) return null;
    const img = artOf(card).media?.image_url;
    return (
      <span key={key} className="bg-thumb" title={card.name}>
        {img ? <CardImg src={img} alt="" w={120} draggable={false} /> : <i>{card.name.slice(0, 2)}</i>}
        {qty > 1 && <b>{qty}</b>}
      </span>
    );
  }

  function renderNode(n) {
    const p = posOf(n);
    const L = lists.get(n.id);
    const active = builds.activeId === n.id;
    const miss = n.kind === 'build' && core ? sumOf(missingCore(lists.get(core.id), L)) : 0;
    const t = n.kind === 'note' ? null : thumbsFor(n);
    const rec = n.kind === 'note' ? null : recordOf(n.id);
    const hit = highlight?.per.get(n.id);
    const status = n.kind === 'build' ? STATUSES.find(x => x.id === n.status) : null;
    return (
      <div
        key={n.id}
        className={`bg-node kind-${n.kind}${active ? ' active' : ''}${selId === n.id ? ' selected' : ''}${dragPos?.id === n.id ? ' dragging' : ''}${n.status === 'retired' ? ' retired' : ''}${highlight ? (hit ? ' found' : ' dim') : ''}${tagOn && !highlight && !(n.tags ?? []).includes(tagOn) ? ' dim' : ''}`}
        style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H }}
        role="button"
        tabIndex={0}
        aria-pressed={selId === n.id}
        aria-label={`${KIND_LABEL[n.kind]}: ${n.name}${active ? ' (loaded)' : ''}`}
        onPointerDown={(e) => onPointerDown(e, n)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { dragRef.current = null; setDragPos(null); }}
        onDoubleClick={() => n.kind !== 'note' && onLoad(n.id)}
        onContextMenu={(e) => openMenu(e, n)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelId(n.id); } }}
      >
        <div className="bg-node-head">
          <span className="bg-kind">{KIND_LABEL[n.kind]}</span>
          <span className="bg-node-name">{n.name || 'Untitled'}</span>
          {active && <span className="bg-loaded" title="This list is loaded in the builder">Loaded</span>}
          {!active && status && <span className={`bg-status s-${status.id}`}>{status.label}</span>}
        </div>
        {(n.tags?.length ?? 0) > 0 && (
          <div className="bg-node-tags">
            {n.tags.slice(0, 3).map(tg => <span key={tg} className="bg-tag" style={{ '--h': tagHue(tg) }}>{tg}</span>)}
            {n.tags.length > 3 && <span className="bg-tag more">+{n.tags.length - 3}</span>}
          </div>
        )}
        {hit && hit.main != null && (
          <span className="bg-found" title={`${hit.main} in main${hit.sb ? `, ${hit.sb} in sideboard` : ''}`}>
            ×{hit.main}{hit.sb ? ` +${hit.sb} SB` : ''}
          </span>
        )}
        {n.kind === 'note' ? (
          <p className="bg-note-text">{n.notes || 'Empty note — select to write.'}</p>
        ) : (
          <>
            <div className="bg-node-meta">
              {n.kind === 'core'
                ? <span>{countMain(L.main, cardById)} core cards</span>
                : <span>Main <b>{countMain(L.main, cardById)}</b>/{R.main.max}{countZone(L.sideboard) ? ` · SB ${countZone(L.sideboard)}` : ''}</span>}
              <span className="bg-meta-r">
                {rec && <span className={`bg-rec${rec.pct >= 50 ? ' up' : ' down'}`} title={`${rec.pct}% win rate`}>{recordText(rec)}</span>}
                {miss > 0 && <span className="bg-warn" title="Core cards this build doesn't play">−{miss} core</span>}
              </span>
            </div>
            <div className="bg-thumbs" aria-label={t.label}>
              {t.ids.slice(0, THUMBS).map(id => thumb(id, id, L.main[id]))}
              {t.ids.length > THUMBS && <span className="bg-thumb more">+{t.ids.length - THUMBS}</span>}
              {!t.ids.length && <span className="bg-thumb-empty">No cards yet</span>}
            </div>
            <p className="bg-node-notes">{n.notes ? n.notes.split('\n')[0] : <span>{t.label}</span>}</p>
          </>
        )}
      </div>
    );
  }

  // Phones: the canvas becomes an indented outline — core on top, builds
  // depth-first under their parent, notes at the end. Tap a row for details.
  function renderMobileList() {
    const kids = new Map();
    const roots = [];
    for (const n of nodes) {
      if (n.kind === 'note') continue;
      const pid = n.parents?.find(id => byId.get(id) && byId.get(id).kind !== 'note');
      if (pid && n.kind !== 'core') { if (!kids.has(pid)) kids.set(pid, []); kids.get(pid).push(n); }
      else roots.push(n);
    }
    roots.sort((a, b) => (a.kind === 'core' ? -1 : b.kind === 'core' ? 1 : 0));
    const rows = [];
    const seen = new Set();
    const walk = (n, depth) => {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      rows.push([n, depth]);
      for (const c of kids.get(n.id) ?? []) walk(c, depth + 1);
    };
    roots.forEach(n => walk(n, 0));
    const notes = nodes.filter(n => n.kind === 'note');
    const dimmed = (n) => (highlight ? !highlight.per.get(n.id) : tagOn && !(n.tags ?? []).includes(tagOn));
    return (
      <div className="bg-mlist" role="list" aria-label="Builds">
        {rows.map(([n, depth]) => {
          const L = lists.get(n.id);
          const active = builds.activeId === n.id;
          const status = n.kind === 'build' ? STATUSES.find(x => x.id === n.status) : null;
          const rec = recordOf(n.id);
          const parent = n.parents?.map(id => byId.get(id)).find(p => p && p.kind !== 'note');
          const d = n.kind === 'build' && parent ? diffLists(lists.get(parent.id), L).main : null;
          const plus = d ? sumOf(d.adds) : 0, minus = d ? sumOf(d.cuts) : 0;
          const hit = highlight?.per.get(n.id);
          const t = thumbsFor(n);
          return (
            <div key={n.id} role="listitem" className="bg-mrow-wrap" style={{ '--depth': Math.min(depth, 5) }} onContextMenu={(e) => openMenu(e, n)}>
              <button
                className={`bg-mrow kind-${n.kind}${active ? ' active' : ''}${selId === n.id ? ' selected' : ''}${n.status === 'retired' ? ' retired' : ''}${dimmed(n) ? ' dim' : ''}`}
                onClick={() => setSelId(n.id)}
                aria-label={`${KIND_LABEL[n.kind]}: ${n.name}${active ? ' (loaded)' : ''}`}
              >
                <span className="bg-mrow-top">
                  <span className="bg-kind">{KIND_LABEL[n.kind]}</span>
                  <span className="bg-node-name">{n.name || 'Untitled'}</span>
                  {active && <span className="bg-loaded">Loaded</span>}
                  {!active && status && <span className={`bg-status s-${status.id}`}>{status.label}</span>}
                  <span className="bg-mrow-chev" aria-hidden="true">›</span>
                </span>
                <span className="bg-mrow-meta">
                  {n.kind === 'core'
                    ? <span>{countMain(L.main, cardById)} core cards</span>
                    : <span>Main <b>{countMain(L.main, cardById)}</b>/{R.main.max}{countZone(L.sideboard) ? ` · SB ${countZone(L.sideboard)}` : ''}</span>}
                  {d && (plus || minus) ? <span className="bg-mrow-diff"><b className="up">+{plus}</b> <b className="down">−{minus}</b> vs {parent.name}</span> : null}
                  {rec && <span className={`bg-rec${rec.pct >= 50 ? ' up' : ' down'}`}>{recordText(rec)}</span>}
                  {hit && hit.main != null && <span className="bg-found">×{hit.main}{hit.sb ? ` +${hit.sb} SB` : ''}</span>}
                </span>
                {t.ids.length > 0 && (
                  <span className="bg-thumbs" aria-label={t.label}>
                    {t.ids.slice(0, 6).map(id => thumb(id, id, L.main[id]))}
                    {t.ids.length > 6 && <span className="bg-thumb more">+{t.ids.length - 6}</span>}
                  </span>
                )}
                {(n.tags?.length ?? 0) > 0 && (
                  <span className="bg-node-tags">
                    {n.tags.slice(0, 4).map(tg => <span key={tg} className="bg-tag" style={{ '--h': tagHue(tg) }}>{tg}</span>)}
                  </span>
                )}
              </button>
              {n.kind !== 'note' && (
                <button className="bg-mrow-add" onClick={() => branchFrom(n)} aria-label={`Branch a new build from ${n.name}`} title="Branch from here">＋</button>
              )}
            </div>
          );
        })}
        {notes.length > 0 && (
          <div className="bg-mnotes">
            {notes.map(n => (
              <button key={n.id} className={`bg-mnote${selId === n.id ? ' selected' : ''}`} onClick={() => setSelId(n.id)} onContextMenu={(e) => openMenu(e, n)}>
                <b>{n.name || 'Note'}</b>
                <span>{n.notes || 'Empty note — tap to write.'}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  function renderEdges() {
    return nodes.flatMap(n => (n.parents ?? []).map(pid => {
      const parent = byId.get(pid);
      if (!parent) return null;
      const a = posOf(parent), b = posOf(n);
      let d, x1, y1, x2, y2;
      if (b.y >= a.y + NODE_H + 24 || b.y + NODE_H + 24 <= a.y) {
        // Stacked: bottom → top (or top → bottom when the child sits above).
        const down = b.y > a.y;
        x1 = a.x + NODE_W / 2; y1 = down ? a.y + NODE_H : a.y;
        x2 = b.x + NODE_W / 2; y2 = down ? b.y : b.y + NODE_H;
        const bend = Math.max(40, Math.abs(y2 - y1) / 2) * (down ? 1 : -1);
        d = `M${x1},${y1} C${x1},${y1 + bend} ${x2},${y2 - bend} ${x2},${y2 - (down ? 6 : -6)}`;
      } else {
        // Side by side: edge to edge, horizontally.
        const right = b.x > a.x;
        x1 = right ? a.x + NODE_W : a.x; y1 = a.y + NODE_H / 2;
        x2 = right ? b.x : b.x + NODE_W; y2 = b.y + NODE_H / 2;
        const bend = Math.max(30, Math.abs(x2 - x1) / 2) * (right ? 1 : -1);
        d = `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2 - (right ? 6 : -6)},${y2}`;
      }
      const note = n.kind === 'note' || parent.kind === 'note';
      let label = null;
      if (!note) {
        const dm = diffLists(lists.get(pid), lists.get(n.id)).main;
        const add = sumOf(dm.adds), cut = sumOf(dm.cuts);
        if (add || cut) label = { x: (x1 + x2) / 2, y: (y1 + y2) / 2, add, cut };
      }
      const hot = selId === n.id || selId === pid;
      return (
        <g key={`${pid}-${n.id}`} className={`bg-edge${note ? ' note' : ''}${hot ? ' hot' : ''}`}>
          <path d={d} markerEnd="url(#bg-arrow)" />
          {label && (
            <g transform={`translate(${label.x},${label.y})`}>
              {label.add && label.cut ? (
                <>
                  <rect x="-34" y="-11" width="68" height="22" rx="11" />
                  <text x="-6" y="4" textAnchor="end" className="add">+{label.add}</text>
                  <text x="4" y="4" className="cut">−{label.cut}</text>
                </>
              ) : (
                <>
                  <rect x="-20" y="-11" width="40" height="22" rx="11" />
                  <text x="0" y="4" textAnchor="middle" className={label.add ? 'add' : 'cut'}>{label.add ? `+${label.add}` : `−${label.cut}`}</text>
                </>
              )}
            </g>
          )}
        </g>
      );
    }));
  }

  function doMerge(from, intoId) {
    const into = byId.get(intoId);
    if (!from || !into) return;
    offerUndo(`Merged ${from.name} into ${into.name}`, builds.activeId === from.id
      ? { ...builds, nodes: builds.nodes.map(n => (n.id === from.id ? { ...n, list: snapshotZones(deck) } : n)) }
      : builds, { matches: deck.matches, siding: deck.siding, zones: snapshotZones(deck) });
    mutateDeck(d => mergeBuilds(d, from.id, intoId));
    setSelId(intoId);
    setSpot(null);
  }
  function saveVersion(node, label = '') {
    patchNode(node.id, { history: withVersion(node, lists.get(node.id), label).history });
  }
  function restoreVersion(node, v) {
    mutateDeck(d => {
      const live = d.builds.nodes.find(n => n.id === node.id);
      // Keep what's there now as a version first, so a restore can be undone.
      const kept = withVersion(live, nodeList(d, live), 'Before restore');
      const d2 = { ...d, builds: { ...d.builds, nodes: d.builds.nodes.map(n => (n.id === node.id ? kept : n)) } };
      return setNodeList(d2, node.id, v.list);
    });
    setVerOpen(null);
  }
  function addTag(node, raw) {
    const tg = raw.trim().slice(0, 24);
    setTagDraft({ id: node.id, q: '' });
    // "core" isn't a label: it makes this build the deck's main branch.
    if (isCoreTag(tg)) {
      if (node.kind === 'build') mutateDeck(d => ({ ...d, builds: promoteToCore(d.builds, node.id) }));
      return;
    }
    if (!tg || (node.tags ?? []).includes(tg)) return;
    patchNode(node.id, { tags: [...(node.tags ?? []), tg] });
  }

  function renderDiffRows(pairs, sign) {
    return pairs.map(([id, q]) => {
      const card = cardById.get(id);
      if (!card) return null;
      return (
        <li key={id}>
          <button className="bg-diff-row" onClick={() => onOpenModal?.(card)}>
            {thumb(id)}
            <span className="bg-diff-name">{card.name}</span>
            <span className={`bg-diff-q ${sign}`}>{sign === 'add' ? '+' : '−'}{q}</span>
          </button>
        </li>
      );
    });
  }

  // Cards in a list, by cost then name: [[id, qty]] → rows.
  const byCost = (pairs) => [...pairs].sort(([a], [b]) => {
    const ca = cardById.get(a), cb = cardById.get(b);
    return (costOf?.(ca) ?? 99) - (costOf?.(cb) ?? 99) || (ca?.name ?? '').localeCompare(cb?.name ?? '');
  });
  // ctx: { nodeId, zone, inBuild } — which list the steppers edit.
  function renderCardRows(pairs, tone, ctx) {
    return byCost(pairs).map(([id, q]) => {
      const card = cardById.get(id);
      if (!card) return null;
      const cost = costOf?.(card);
      const cap = capFor(id);
      const total = ctx ? (lists.get(ctx.nodeId)?.[ctx.zone]?.[id] ?? 0) : q;
      return (
        <li key={id} className={`bg-card-row ${tone}`}>
          <button className="bg-card-main" onClick={() => onOpenModal?.(card)} title={`${card.name} — details`}>
            <span className="bg-card-cost">{cost ?? '–'}</span>
            {thumb(id)}
            <span className="bg-diff-name">{card.name}</span>
          </button>
          {tone === 'miss' ? (
            <>
              <span className="bg-card-q">−{q}</span>
              <button className="bg-mini-btn" title="Add the missing copies back" onClick={() => editCard(ctx.nodeId, 'main', id, q)}>Add back</button>
            </>
          ) : ctx ? (
            <span className="bg-stepper">
              {tone === 'flex' && ctx.inBuild && core && (
                <button className="bg-mini-btn core" title={`Move to ${core.name}: every build should play it`} aria-label={`Add ${card.name} to the core`} onClick={() => editCard(core.id, 'main', id, q)}>◆ Core</button>
              )}
              {tone === 'core' && ctx.inBuild && core && (
                <button className="bg-mini-btn" title={`Take out of ${core.name} (stays in this build)`} aria-label={`Take ${card.name} out of the core`} onClick={() => editCard(core.id, 'main', id, -q)}>◇</button>
              )}
              <button aria-label={`One less ${card.name}`} onClick={() => editCard(ctx.nodeId, ctx.zone, id, -1)}>−</button>
              <b>{tone === 'flex' ? `+${q}` : total}</b>
              <button aria-label={`One more ${card.name}`} disabled={total >= cap} onClick={() => editCard(ctx.nodeId, ctx.zone, id, 1)}>+</button>
            </span>
          ) : <span className="bg-card-q">×{q}</span>}
        </li>
      );
    });
  }
  function cardGroup(title, pairs, tone, hint, ctx) {
    if (!pairs.length) return null;
    return (
      <div className={`bg-card-group ${tone}`}>
        <h5>{title} <span>{pairs.reduce((n, [, q]) => n + q, 0)}</span></h5>
        {hint && <p className="bg-insp-hint">{hint}</p>}
        <ul className="bg-diff">{renderCardRows(pairs, tone, ctx)}</ul>
      </div>
    );
  }

  function ignoreSuggestion(key) {
    mutateDeck(d => ({ ...d, builds: { ...d.builds, ignored: [...new Set([...(d.builds.ignored ?? []), key])] } }));
    setSpot(null);
  }
  function applySuggestion(kind, sg) {
    editCard(core.id, 'main', sg.id, sg.qty - sg.have);
    setSpot(null);
  }
  function insightAction(it) {
    const [a, b] = it.nodeIds;
    if (it.kind === 'twins') {
      return (
        <span className="bg-sugg-acts">
          <button className="bg-mini-btn" onClick={() => { setSelId(a); setCompareTo(c => ({ ...c, [a]: b })); setSpot(null); }}>Compare</button>
          <button className="bg-mini-btn" onClick={() => doMerge(byId.get(b), a)} title={`Fold ${byId.get(b)?.name} into ${byId.get(a)?.name}`}>Merge</button>
        </span>
      );
    }
    if (it.kind === 'best' && builds.activeId !== a) {
      return <button className="bg-mini-btn core" onClick={() => onLoad(a)}>Load</button>;
    }
    if (it.kind === 'flex' && it.tone === 'info') return null;
    return <button className="bg-mini-btn" onClick={() => { setSelId(a); setSpot(null); }}>Open</button>;
  }
  function renderSuggestions() {
    if (!core || !sugg) return null;
    const flex = insights.find(i => i.kind === 'flex');
    const notes = insights.filter(i => i.kind !== 'flex' || i.tone === 'warn');
    const winUp = winners.filter(x => x.gap > 0).slice(0, 4);
    const winDown = winners.filter(x => x.gap < 0).slice(0, 4);
    const n = sugg.add.length + sugg.drop.length + notes.length + winUp.length + winDown.length;
    const winRow = (x) => {
      const card = cardById.get(x.id);
      if (!card) return null;
      const inCore = (lists.get(core.id)?.main?.[x.id] ?? 0) > 0;
      return (
        <li
          key={`win-${x.id}`}
          className={`bg-sugg-row ${x.gap > 0 ? 'add' : 'drop'}`}
          onMouseEnter={() => setSpot({ id: x.id, nodeIds: x.nodeIds })}
          onMouseLeave={() => setSpot(null)}
        >
          <button className="bg-card-main" onClick={() => onOpenModal?.(card)} title={`${card.name} — details`}>
            {thumb(x.id)}
            <span className="bg-sugg-text">
              <span className="bg-diff-name">{card.name}</span>
              <span className="bg-sugg-stat bg-win-stat">
                <b className={x.gap > 0 ? 'up' : 'down'}>{x.with.pct}%</b> with ({x.with.w}–{x.with.l})
                {' · '}{x.without.pct}% without ({x.without.w}–{x.without.l})
              </span>
            </span>
          </button>
          {x.gap > 0 && !inCore && (
            <span className="bg-sugg-acts">
              <button className="bg-mini-btn core" onClick={() => { editCard(core.id, 'main', x.id, 1); setSpot(null); }}>Add to core</button>
            </span>
          )}
        </li>
      );
    };
    const row = (kind, sg) => {
      const card = cardById.get(sg.id);
      if (!card) return null;
      const share = Math.round((sg.n / sg.total) * 100);
      const action = kind === 'add'
        ? (sg.have ? `Core to ×${sg.qty}` : `Add ×${sg.qty}`)
        : (sg.qty ? `Core to ×${sg.qty}` : 'Drop');
      return (
        <li
          key={`${kind}-${sg.id}`}
          className={`bg-sugg-row ${kind}`}
          onMouseEnter={() => setSpot({ id: sg.id, nodeIds: sg.nodeIds })}
          onMouseLeave={() => setSpot(null)}
          onFocus={() => setSpot({ id: sg.id, nodeIds: sg.nodeIds })}
          onBlur={() => setSpot(null)}
        >
          <button className="bg-card-main" onClick={() => onOpenModal?.(card)} title={`${card.name} — details`}>
            {thumb(sg.id)}
            <span className="bg-sugg-text">
              <span className="bg-diff-name">{card.name}</span>
              <span className="bg-sugg-stat">
                <span className="bg-sugg-bar" aria-hidden="true"><i style={{ width: `${share}%` }} /></span>
                {kind === 'add' ? `in ${sg.n} of ${sg.total} builds` : `${sg.n} of ${sg.total} builds cut it`}
              </span>
            </span>
          </button>
          <span className="bg-sugg-acts">
            <button className={`bg-mini-btn${kind === 'add' ? ' core' : ''}`} onClick={() => applySuggestion(kind, sg)}>{action}</button>
            <button className="bg-sugg-x" aria-label={`Ignore this suggestion for ${card.name}`} title="Ignore" onClick={() => ignoreSuggestion(`${kind}:${sg.id}`)}>✕</button>
          </span>
        </li>
      );
    };
    return (
      <section className={`bg-sugg${sugOpen ? ' open' : ''}${n ? ' has' : ''}`} aria-label="Suggestions">
        <button className="bg-sugg-head" aria-expanded={sugOpen} onClick={() => setSugOpen(o => !o)}>
          <span className="bg-sugg-title">Suggestions</span>
          {n > 0 ? <span className="bg-sugg-n">{n}</span> : <span className="bg-sugg-ok">All good</span>}
          <span className="bg-sugg-chev" aria-hidden="true">{sugOpen ? '▾' : '▸'}</span>
        </button>
        {sugOpen && (
          <div className="bg-sugg-body">
            {flex && flex.tone === 'info' && <p className="bg-sugg-flex">{flex.text}</p>}
            {sugg.builds < 2 && (
              <p className="bg-insp-hint">Core suggestions start once you have 2 or more active builds.</p>
            )}
            {sugg.builds >= 2 && sugg.add.length + sugg.drop.length === 0 && (
              <p className="bg-insp-hint">
                The core matches your {sugg.builds} active builds — no card most of them share is missing, and none of them cut a core card.
              </p>
            )}
            {sugg.add.length > 0 && (
              <>
                <h5>Most builds play these — add to core?</h5>
                <ul className="bg-diff">{sugg.add.map(sg => row('add', sg))}</ul>
              </>
            )}
            {sugg.drop.length > 0 && (
              <>
                <h5>Most builds cut these — trim the core?</h5>
                <ul className="bg-diff">{sugg.drop.map(sg => row('drop', sg))}</ul>
              </>
            )}
            {winUp.length > 0 && (
              <>
                <h5>Builds with these win more</h5>
                <ul className="bg-diff">{winUp.map(winRow)}</ul>
              </>
            )}
            {winDown.length > 0 && (
              <>
                <h5>Builds with these win less</h5>
                <ul className="bg-diff">{winDown.map(winRow)}</ul>
              </>
            )}
            {notes.length > 0 && (
              <>
                <h5>Builds</h5>
                <ul className="bg-diff">
                  {notes.map((it, i) => (
                    <li
                      key={`${it.kind}-${i}`}
                      className={`bg-insight ${it.tone}`}
                      onMouseEnter={() => setSpot({ nodeIds: it.nodeIds })}
                      onMouseLeave={() => setSpot(null)}
                    >
                      <span className="bg-insight-dot" aria-hidden="true" />
                      <span className="bg-insight-text">{it.text}</span>
                      {insightAction(it)}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {(builds.ignored?.length ?? 0) > 0 && (
              <button className="bg-sugg-reset" onClick={() => mutateDeck(d => ({ ...d, builds: { ...d.builds, ignored: [] } }))}>
                Show {builds.ignored.length} ignored
              </button>
            )}
          </div>
        )}
      </section>
    );
  }

  function renderAddCard(node) {
    const addQ = addSearch.id === node.id ? addSearch.q : '';
    const hits = addQ.trim() ? searchCards?.(addQ) ?? [] : [];
    const L = lists.get(node.id);
    return (
      <div className="bg-add">
        <input
          type="search"
          value={addQ}
          onChange={(e) => setAddSearch({ id: node.id, q: e.target.value })}
          placeholder={`Add a card to ${node.kind === 'core' ? 'the core' : 'this build'}…`}
          aria-label="Search cards to add"
        />
        {hits.length > 0 && (
          <ul className="bg-add-list">
            {hits.map(c => {
              const inMain = L?.main[c.id] ?? 0;
              const full = inMain >= capFor(c.id);
              return (
                <li key={c.id}>
                  {thumb(c.id)}
                  <span className="bg-diff-name">{c.name}</span>
                  {inMain > 0 && <span className="bg-card-q">×{inMain}</span>}
                  <button className="bg-mini-btn" disabled={full} onClick={() => editCard(node.id, 'main', c.id, 1)}>{full ? 'Max' : '+ Main'}</button>
                  {node.kind !== 'core' && <button className="bg-mini-btn" onClick={() => editCard(node.id, 'sideboard', c.id, 1)}>+ SB</button>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  }

  function renderInspector() {
    if (!sel) return null;
    const L = lists.get(sel.id);
    const active = builds.activeId === sel.id;
    const banned = descendantsOf(nodes, sel.id);
    const parentChoices = nodes.filter(n => n.id !== sel.id && !banned.has(n.id));
    const listNodes = nodes.filter(n => n.kind !== 'note' && n.id !== sel.id);
    const defaultCmp = sel.parents?.find(id => byId.get(id)?.kind !== 'note') ?? (sel.kind !== 'core' ? core?.id : null);
    const cmpId = compareTo[sel.id] && byId.has(compareTo[sel.id]) ? compareTo[sel.id] : defaultCmp;
    const cmp = cmpId ? byId.get(cmpId) : null;
    const diff = L && cmp ? diffLists(lists.get(cmp.id), L) : null;

    // Split the main deck: core copies on top, everything this build plays
    // beyond the core underneath.
    let inCore = [], offCore = [], miss = [];
    if (L) {
      const coreMain = sel.kind === 'core' || !core ? L.main : lists.get(core.id).main;
      for (const [id, q] of Object.entries(L.main)) {
        const c = Math.min(q, coreMain[id] ?? 0);
        if (c) inCore.push([id, c]);
        if (q > c) offCore.push([id, q - c]);
      }
      if (sel.kind === 'build' && core) miss = missingCore(lists.get(core.id), L);
    }
    const side = L ? Object.entries(L.sideboard || {}) : [];

    return (
      <aside className="bg-inspector" aria-label={`${KIND_LABEL[sel.kind]} details`}>
        <div className="bg-insp-head">
          <span className={`bg-kind ${sel.kind}`}>{KIND_LABEL[sel.kind]}</span>
          <DraftInput
            key={`name-${sel.id}`}
            className="bg-insp-name"
            aria-label="Name"
            value={sel.name}
            onCommit={(v) => patchNode(sel.id, { name: v })}
          />
          <button className="bg-icon-btn" aria-label="Close details" onClick={() => setSelId(null)}>✕</button>
        </div>

        {sel.kind !== 'note' && (
          <div className="bg-insp-actions">
            {active
              ? <button className="btn primary" onClick={onGoBuild}>Edit cards in Build</button>
              : <button className="btn primary" onClick={() => onLoad(sel.id)}>Load into builder</button>}
            <button className="btn ghost" onClick={() => branchFrom(sel)}>Branch from here</button>
          </div>
        )}
        {sel.kind !== 'note' && (
          <div className="bg-insp-actions bg-copy-row">
            <button className="btn" onClick={() => copyText(`list-${sel.id}`, decklistFor(lists.get(sel.id)))}>
              {copied === `list-${sel.id}` ? '✓ Copied' : 'Copy decklist'}
            </button>
            {onPlaytest && (
              <button className="btn" onClick={() => onPlaytest(lists.get(sel.id), sel.name)} title="Draw sample hands from this list">Playtest</button>
            )}
            <OverflowMenu
              label={`More actions for ${sel.name || KIND_LABEL[sel.kind]}`}
              items={[
                sel.kind === 'build' && sel.parents?.some(id => byId.get(id)?.kind !== 'note')
                  && { label: 'Copy changes', hint: 'vs parent', onSelect: () => copyText(`chg-${sel.id}`, changesText(sel)) },
                onOpenOnline && { label: R.openOnline?.label ?? 'Open online', hint: '↗', onSelect: () => onOpenOnline(lists.get(sel.id), sel.name) },
                onShare && { label: 'Get link', hint: 'For anyone', onSelect: () => onShare(lists.get(sel.id), sel.name, sel.notes) },
                { label: 'Save version now', onSelect: () => saveVersion(sel, new Date().toLocaleDateString()) },
                sel.kind !== 'core' && 'divider',
                sel.kind !== 'core' && { label: `Delete ${sel.kind}…`, danger: true, onSelect: () => removeNode(sel) },
              ]}
            />
            {copied === `chg-${sel.id}` && <span className="bg-copied" role="status">✓ Changes copied</span>}
          </div>
        )}
        {active && sel.kind !== 'note' && (
          <p className="bg-insp-hint">Loaded — changes you make in the builder save to this {sel.kind === 'core' ? 'core' : 'build'}.</p>
        )}

        {sel.kind === 'build' && (
          <div className="bg-status-pick seg" role="radiogroup" aria-label="Build status">
            {STATUSES.map(st => (
              <button
                key={st.id}
                role="radio"
                aria-checked={sel.status === st.id}
                className={`s-${st.id}${sel.status === st.id ? ' active' : ''}`}
                onClick={() => patchNode(sel.id, { status: sel.status === st.id ? null : st.id })}
              >{st.label}</button>
            ))}
          </div>
        )}
        <div className="bg-tags-edit" aria-label="Tags">
          {(sel.tags ?? []).map(tg => (
            <span key={tg} className="bg-tag" style={{ '--h': tagHue(tg) }}>
              {tg}
              <button aria-label={`Remove tag ${tg}`} onClick={() => patchNode(sel.id, { tags: sel.tags.filter(x => x !== tg) })}>✕</button>
            </span>
          ))}
          <input
            className="bg-tag-input"
            list="bg-tag-options"
            value={tagDraft.id === sel.id ? tagDraft.q : ''}
            onChange={(e) => setTagDraft({ id: sel.id, q: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(sel, e.currentTarget.value); } }}
            onBlur={(e) => e.currentTarget.value && addTag(sel, e.currentTarget.value)}
            placeholder={sel.kind === 'build' ? '＋ Tag (core, aggro, tech…)' : '＋ Tag (aggro, tech, local meta…)'}
            title={sel.kind === 'build' ? 'Tag "core" to make this build the main branch' : undefined}
            aria-label="Add a tag"
          />
          <datalist id="bg-tag-options">
            {sel.kind === 'build' && <option value="core">core — make this the main branch</option>}
            {tagsAll.filter(tg => !(sel.tags ?? []).includes(tg)).map(tg => <option key={tg} value={tg} />)}
          </datalist>
        </div>

        {sel.kind !== 'note' && (() => {
          const rec = recordOf(sel.id);
          return (
            <p className="bg-insp-rec">
              {rec
                ? <><b className={rec.pct >= 50 ? 'up' : 'down'}>{recordText(rec)}</b> · {rec.pct}% win rate with this {sel.kind === 'core' ? 'core' : 'build'} loaded</>
                : <>No matches yet — matches you log in Details while this is loaded count here.</>}
            </p>
          );
        })()}

        {L && needOf && (() => {
          const need = needOf(L);
          if (!need) return null;
          return (
            <p className={`bg-insp-need${need.cards ? '' : ' ok'}`}>
              {need.cards
                ? <>You're <b>{need.cards}</b> card{need.cards === 1 ? '' : 's'} short of building this — about <b>{fmtMoney(need.cost)}</b>{need.unpriced ? ` (+${need.unpriced} unpriced)` : ''}.</>
                : <>✓ You own every card in this {sel.kind === 'core' ? 'core' : 'build'}.</>}
            </p>
          );
        })()}

        {L && (
          <div className="bg-insp-block bg-cards">
            <h4>
              {sel.kind === 'core' ? 'Core package' : 'Main deck'}
              <span className="bg-cards-n">{countMain(L.main, cardById)}{sel.kind === 'core' ? '' : `/${R.main.max}`}</span>
            </h4>
            {renderAddCard(sel)}
            {!inCore.length && !offCore.length && <p className="bg-insp-hint">No cards yet — search above to add some.</p>}
            {sel.kind === 'core'
              ? cardGroup('Core', inCore, 'core', null, { nodeId: sel.id, zone: 'main' })
              : <>
                  {cardGroup('Core', inCore, 'core', null, { nodeId: sel.id, zone: 'main', inBuild: true })}
                  {cardGroup('Off-core', offCore, 'flex', core ? `What this build plays beyond ${core.name}. ◆ moves a card into the core.` : null, { nodeId: sel.id, zone: 'main', inBuild: true })}
                  {cardGroup('Missing core', miss, 'miss', null, { nodeId: sel.id, zone: 'main' })}
                </>}
            {cardGroup('Sideboard', side, 'side', null, { nodeId: sel.id, zone: 'sideboard' })}
          </div>
        )}

        <label className="bg-field">
          <span>Notes</span>
          <DraftInput
            key={`notes-${sel.id}`}
            multiline
            rows={sel.kind === 'note' ? 8 : 4}
            value={sel.notes ?? ''}
            placeholder={sel.kind === 'note' ? 'Matchup thoughts, test results, ideas…' : 'Why this build exists, what it beats, what to test…'}
            onCommit={(v) => patchNode(sel.id, { notes: v })}
          />
        </label>

        {L && listNodes.length > 0 && (
          <details className="bg-insp-block bg-compare" open={Boolean(compareTo[sel.id]) || undefined}>
            <summary>Compare with another build</summary>
            <label className="bg-cmp">
              <span>Compared to</span>
              <select value={cmp?.id ?? ''} onChange={(e) => setCompareTo(c => ({ ...c, [sel.id]: e.target.value }))}>
                {!cmp && <option value="">Choose…</option>}
                {listNodes.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
              </select>
            </label>
            {diff && (diff.total === 0
              ? <p className="bg-insp-hint">Same cards as {cmp.name}.</p>
              : ['main', 'sideboard'].map(z => (diff[z].adds.length + diff[z].cuts.length > 0) && (
                  <div key={z} className="bg-diff-zone">
                    <h5>{z === 'main' ? 'Main deck' : 'Sideboard'}</h5>
                    <ul className="bg-diff">
                      {renderDiffRows(diff[z].adds, 'add')}
                      {renderDiffRows(diff[z].cuts, 'cut')}
                    </ul>
                  </div>
                )))}
          </details>
        )}

        {L && (() => {
          const history = [...(sel.history ?? [])].reverse();
          return (
            <details className="bg-insp-block bg-versions">
              <summary>Versions <span className="bg-cards-n">{history.length}</span></summary>
              <div className="bg-ver-save">
                <button className="btn" onClick={() => saveVersion(sel, new Date().toLocaleDateString())}>Save version now</button>
                <span className="bg-insp-hint">A version is also saved each time you load a different build.</span>
              </div>
              {history.length > 0 && (
                <ol className="bg-ver-list">
                  {history.map(v => {
                    const d = diffLists(v.list, L);
                    const adds = d.main.adds.reduce((n, [, q]) => n + q, 0) + d.sideboard.adds.reduce((n, [, q]) => n + q, 0);
                    const cuts = d.main.cuts.reduce((n, [, q]) => n + q, 0) + d.sideboard.cuts.reduce((n, [, q]) => n + q, 0);
                    const open = verOpen === v.id;
                    return (
                      <li key={v.id} className={open ? 'open' : ''}>
                        <div className="bg-ver-row">
                          <span className="bg-ver-when" title={new Date(v.ts).toLocaleString()}>
                            {new Date(v.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                            {' '}{new Date(v.ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                          </span>
                          {v.label && <span className="bg-ver-label">{v.label}</span>}
                          <span className="bg-ver-delta">
                            {adds + cuts === 0 ? 'Same as now' : <>Now: <b className="up">+{adds}</b> <b className="down">−{cuts}</b></>}
                          </span>
                          {adds + cuts > 0 && (
                            <button className="bg-mini-btn" aria-expanded={open} onClick={() => setVerOpen(open ? null : v.id)}>{open ? 'Hide' : 'Changes'}</button>
                          )}
                          {adds + cuts > 0 && <button className="bg-mini-btn core" onClick={() => restoreVersion(sel, v)}>Restore</button>}
                        </div>
                        {open && ['main', 'sideboard'].map(z => (d[z].adds.length + d[z].cuts.length > 0) && (
                          <div key={z} className="bg-diff-zone">
                            <h5>{z === 'main' ? 'Main deck' : 'Sideboard'} — since this version</h5>
                            <ul className="bg-diff">
                              {renderDiffRows(d[z].adds, 'add')}
                              {renderDiffRows(d[z].cuts, 'cut')}
                            </ul>
                          </div>
                        ))}
                      </li>
                    );
                  })}
                </ol>
              )}
            </details>
          );
        })()}

        {sel.kind === 'build' && listNodes.length > 0 && (() => {
          const target = byId.get(mergeInto[sel.id]) ? mergeInto[sel.id] : '';
          return (
            <details className="bg-insp-block bg-merge">
              <summary>Merge into another build</summary>
              <p className="bg-insp-hint">
                {sel.name} goes away: its matches, siding plans, notes, tags and child builds move to the one you pick,
                and its card list is kept there as a version.
              </p>
              <div className="bg-merge-row">
                <select value={target} onChange={(e) => setMergeInto(m => ({ ...m, [sel.id]: e.target.value }))} aria-label="Merge into">
                  <option value="">Choose…</option>
                  {listNodes.map(n => <option key={n.id} value={n.id}>{n.kind === 'core' ? `${n.name} (core)` : n.name}</option>)}
                </select>
                <button className="btn" disabled={!target} onClick={() => doMerge(sel, target)}>Merge</button>
              </div>
            </details>
          );
        })()}

        {parentChoices.length > 0 && (
          <div className="bg-insp-block">
            <h4>Branches from</h4>
            <div className="bg-parent-chips">
              {parentChoices.map(n => {
                const on = sel.parents?.includes(n.id);
                return (
                  <button key={n.id} className={`chip${on ? ' active' : ''}`} aria-pressed={on} onClick={() => toggleParent(sel, n.id)}>
                    {on ? '✓ ' : ''}{n.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {sel.kind !== 'core' && (
          <button className="btn ghost danger bg-insp-del" onClick={() => removeNode(sel)}>
            Delete {sel.kind}
          </button>
        )}
      </aside>
    );
  }

  const findField = (
    <label className="bg-find">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input type="search" value={findQ} onChange={(e) => setFindQ(e.target.value)} placeholder="Which builds play…" aria-label="Find a card across builds" />
      {found && <span className="bg-find-n">{found.per.size} of {nodes.filter(n => n.kind !== 'note').length}</span>}
    </label>
  );
  const tagFilterBar = tagsAll.length > 0 && (
    <div className="bg-tag-filter" role="group" aria-label="Show builds tagged">
      {tagsAll.map(tg => (
        <button
          key={tg}
          className={`bg-tag${tagOn === tg ? ' on' : ''}`}
          style={{ '--h': tagHue(tg) }}
          aria-pressed={tagOn === tg}
          onClick={() => setTagFilter(f => (f === tg ? null : tg))}
        >{tg}</button>
      ))}
    </div>
  );

  if (isMobile) {
    return (
      <div className="bg-wrap bg-mobile" onKeyDown={onKeyDown}>
        <div className="bg-toolbar">
          <button className="btn primary" onClick={() => core && branchFrom(core)}>＋ Build</button>
          <button className="btn ghost" onClick={() => addNote()}>＋ Note</button>
          <OverflowMenu
            label="Export the build tree"
            items={[
              { label: copied === 'tree' ? '✓ Copied' : 'Copy build tree', onSelect: () => copyText('tree', exportTree()) },
              { label: 'Download .txt', onSelect: downloadTree },
              onExportImage && { label: imgBusy ? 'Rendering…' : 'Download image', disabled: imgBusy, onSelect: exportMap },
            ].filter(Boolean)}
          />
          {findField}
          {tagFilterBar}
        </div>
        {renderSuggestions()}
        {renderMobileList()}
        {sel && <div className="bg-sheet-scrim" onClick={() => setSelId(null)} aria-hidden="true" />}
        {renderInspector()}
        {undo && (
          <div className="bg-undo" role="status">
            <span>{undo.label}</span>
            <button onClick={runUndo}>Undo</button>
          </div>
        )}
        {renderMenu()}
      </div>
    );
  }

  return (
    <div className="bg-wrap" onKeyDown={onKeyDown}>
      <div className="bg-toolbar">
        <button className="btn" onClick={() => core && branchFrom(core)}>＋ Build from core</button>
        <button className="btn ghost" onClick={() => addNote()}>＋ Note</button>
        <button className="btn ghost" onClick={() => setNodes(ns => arrange(ns))}>Tidy layout</button>
        <span className="bg-export seg" role="group" aria-label="Export the build tree">
          <button onClick={() => copyText('tree', exportTree())} title="Copy every build — core, changes, notes and full decklists">
            {copied === 'tree' ? '✓ Copied' : 'Copy build tree'}
          </button>
          <button onClick={downloadTree} title="Download the build tree as a .txt file" aria-label="Download the build tree as a text file">.txt</button>
          {onExportImage && (
            <button onClick={exportMap} disabled={imgBusy} title="Download the build tree as an image — core, every build's changes and notes">
              {imgBusy ? 'Rendering…' : 'Image'}
            </button>
          )}
        </span>
        {findField}
        {tagFilterBar}
        <span className="bg-tool-hint">Drag to arrange · double-click to load · right-click for actions · Del removes</span>
        <div className="bg-zoom seg" role="group" aria-label="Zoom">
          <button aria-label="Zoom out" disabled={zoomIx === 0} onClick={() => setZoomIx(i => i - 1)}>−</button>
          <span>{Math.round(zoom * 100)}%</span>
          <button aria-label="Zoom in" disabled={zoomIx === ZOOMS.length - 1} onClick={() => setZoomIx(i => i + 1)}>＋</button>
          <button className="bg-fit" onClick={fitView} title="Fit the whole tree in view">Fit</button>
        </div>
      </div>
      <div className="bg-stage">
        {renderSuggestions()}
        <div
          className="bg-scroll"
          ref={scrollRef}
          onClick={(e) => { if (e.target === e.currentTarget || e.target.classList.contains('bg-plane')) setSelId(null); }}
          onContextMenu={(e) => { if (!e.target.closest('.bg-node')) openMenu(e, null); }}
        >
          <div className="bg-sizer" style={{ width: planeW * zoom, height: planeH * zoom }}>
            <div className="bg-plane" style={{ width: planeW, height: planeH, transform: `scale(${zoom})` }}>
              <svg className="bg-edges" width={planeW} height={planeH} aria-hidden="true">
                <defs>
                  <marker id="bg-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M0,0 L10,5 L0,10 z" />
                  </marker>
                </defs>
                {renderEdges()}
              </svg>
              {nodes.map(renderNode)}
            </div>
          </div>
        </div>
        {renderInspector()}
        {undo && (
          <div className="bg-undo" role="status">
            <span>{undo.label}</span>
            <button onClick={runUndo}>Undo</button>
          </div>
        )}
        {renderMenu()}
      </div>
    </div>
  );
}
