// Deck "builds": a core package plus hot-swappable variations of one deck,
// laid out as a graph. Stored on the deck as
//
//   deck.builds = {
//     activeId,          // node whose list is loaded into the builder (or null)
//     nodes: [{
//       id, kind: 'core' | 'build' | 'note', name, notes,
//       parents: [nodeId],  // edges drawn parent → child
//       x, y,               // top-left on the graph plane, px
//       list: { main, sideboard, bench, runes, championId }  // not on notes
//     }],
//   }
//
// The loaded node's list lives in the deck's own zones while it's loaded (so
// every builder feature keeps working untouched); switching snapshots it back
// into its node first, then copies the target's list into the zones.

import { isBattlefield } from './playset';
import { addResult, recordText } from './matchups';

export const NODE_W = 248;
export const NODE_H = 164;
const GAP_X = 48;
const GAP_Y = 96;

const ZONES = ['main', 'sideboard', 'bench'];

export const buildUid = () => `bn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const copyMap = (m) => ({ ...(m || {}) });

/** The deck's current zones as a build list. */
export function snapshotZones(deck) {
  return {
    main: copyMap(deck.main), sideboard: copyMap(deck.sideboard), bench: copyMap(deck.bench),
    runes: copyMap(deck.runes), championId: deck.championId ?? null,
  };
}

/** A node's list — the live deck zones when that node is the loaded one. */
export function nodeList(deck, node) {
  if (!node || node.kind === 'note') return null;
  if (deck.builds?.activeId === node.id) return snapshotZones(deck);
  return node.list ?? { main: {}, sideboard: {}, bench: {}, runes: {}, championId: null };
}

export const countZone = (m) => Object.values(m || {}).reduce((n, q) => n + q, 0);
/** Main-deck size. Battlefields are stored in `main` but don't count toward it. */
export const countMain = (m, cardById) => Object.entries(m || {}).reduce((n, [id, q]) => {
  const card = cardById.get(id);
  return card && isBattlefield(card) ? n : n + q;
}, 0);

/**
 * Card-level difference from `base` to `target` lists, per zone.
 * Returns { main: { adds: [[id, n]], cuts: [[id, n]] }, sideboard: {...}, total }.
 */
export function diffLists(base, target) {
  const out = { total: 0 };
  for (const z of ['main', 'sideboard']) {
    const a = base?.[z] || {}, b = target?.[z] || {};
    const adds = [], cuts = [];
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = (b[id] ?? 0) - (a[id] ?? 0);
      if (d > 0) adds.push([id, d]);
      else if (d < 0) cuts.push([id, -d]);
    }
    out[z] = { adds, cuts };
    out.total += adds.length + cuts.length;
  }
  return out;
}

/** Core cards (main deck) a list is short of: [[id, missingQty]]. */
export function missingCore(coreList, list) {
  const out = [];
  for (const [id, q] of Object.entries(coreList?.main || {})) {
    const have = list?.main?.[id] ?? 0;
    if (have < q) out.push([id, q - have]);
  }
  return out;
}

/** Every node reachable downstream of `id` (its children, their children…). */
export function descendantsOf(nodes, id) {
  const out = new Set();
  const walk = (pid) => {
    for (const n of nodes) {
      if (n.parents?.includes(pid) && !out.has(n.id)) { out.add(n.id); walk(n.id); }
    }
  };
  walk(id);
  return out;
}

/** Set up builds for a deck: a core node and a first build holding the current list. */
export function initBuilds(deck) {
  const current = snapshotZones(deck);
  // Core = the cards already tagged "core", else the whole main deck to trim down.
  const tagged = Object.entries(deck.tags || {}).filter(([id, t]) => t === 'core' && deck.main?.[id]);
  const coreMain = tagged.length
    ? Object.fromEntries(tagged.map(([id]) => [id, deck.main[id]]))
    : copyMap(deck.main);
  const core = {
    id: buildUid(), kind: 'core', name: 'Core package', notes: '', parents: [],
    x: 40 + NODE_W + GAP_X, y: 40,
    list: { main: coreMain, sideboard: {}, bench: {}, runes: copyMap(deck.runes), championId: deck.championId ?? null },
  };
  const first = {
    id: buildUid(), kind: 'build', name: 'Build 1', notes: '', parents: [core.id],
    x: 40 + NODE_W + GAP_X, y: 40 + NODE_H + GAP_Y, list: current,
  };
  return { activeId: first.id, nodes: [core, first] };
}

/** A free spot under `parent` (to the right of its existing children). */
export function spotBelow(nodes, parent) {
  if (!parent) {
    const maxY = nodes.reduce((m, n) => Math.max(m, n.y), 0);
    return { x: 40, y: maxY + NODE_H + GAP_Y };
  }
  const y = parent.y + NODE_H + GAP_Y;
  const taken = nodes.filter(n => Math.abs(n.y - y) < NODE_H && n.x + NODE_W > parent.x - NODE_W);
  const x = taken.length ? Math.max(...taken.map(n => n.x)) + NODE_W + GAP_X : parent.x;
  return { x, y };
}

/** Tidy layered layout: each node one row below its deepest parent. */
export function arrange(nodes) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const depth = new Map();
  const depthOf = (n, seen = new Set()) => {
    if (depth.has(n.id)) return depth.get(n.id);
    if (seen.has(n.id)) return 0; // guard against a cycle
    seen.add(n.id);
    const ps = (n.parents || []).map(id => byId.get(id)).filter(Boolean);
    const d = ps.length ? 1 + Math.max(...ps.map(p => depthOf(p, seen))) : 0;
    depth.set(n.id, d);
    return d;
  };
  nodes.forEach(n => depthOf(n));
  const rows = [];
  // Keep each row's current left-to-right order so a tidy-up doesn't shuffle.
  [...nodes].sort((a, b) => a.x - b.x).forEach(n => { (rows[depth.get(n.id)] ||= []).push(n.id); });
  const widest = Math.max(...rows.map(r => r?.length ?? 0));
  const pos = new Map();
  rows.forEach((row, d) => {
    if (!row) return;
    const offset = ((widest - row.length) * (NODE_W + GAP_X)) / 2;
    row.forEach((id, i) => pos.set(id, { x: 40 + offset + i * (NODE_W + GAP_X), y: 40 + d * (NODE_H + GAP_Y) }));
  });
  return nodes.map(n => ({ ...n, ...pos.get(n.id) }));
}

/**
 * Change a card's count in one node's list. The loaded node edits the deck's
 * live zones (so the builder stays in step); any other node edits its saved
 * list. `cap` is the per-card copy limit. Returns the deck unchanged when
 * nothing would change.
 */
export function adjustNodeCard(deck, nodeId, zone, cardId, delta, cap = 3) {
  const b = deck.builds;
  const node = b?.nodes.find(n => n.id === nodeId);
  if (!node || node.kind === 'note') return deck;
  const live = b.activeId === nodeId;
  const zoneMap = { ...((live ? deck[zone] : node.list?.[zone]) || {}) };
  const prev = zoneMap[cardId] ?? 0;
  const next = Math.max(0, Math.min(cap, prev + delta));
  if (next === prev) return deck;
  if (next === 0) delete zoneMap[cardId]; else zoneMap[cardId] = next;
  if (live) return { ...deck, [zone]: zoneMap };
  const list = { ...(node.list || { main: {}, sideboard: {}, bench: {}, runes: {}, championId: null }), [zone]: zoneMap };
  return { ...deck, builds: { ...b, nodes: b.nodes.map(n => (n.id === nodeId ? { ...n, list } : n)) } };
}

export const STATUSES = [
  { id: 'idea', label: 'Idea' },
  { id: 'testing', label: 'Testing' },
  { id: 'ready', label: 'Ready' },
  { id: 'retired', label: 'Retired' },
];

/**
 * Core suggestions from how the active (non-retired) builds actually play.
 *  - add:  a card at least `addShare` of builds (and 2+) play, at more copies
 *          than the core has. `qty` = copies every one of those builds plays.
 *  - drop: a core card at least `dropShare` of builds (and 2+) play fewer
 *          copies of. `qty` = the most copies all builds still play.
 * `lists` maps node id → list; `ignored` holds "add:<id>" / "drop:<id>" keys.
 */
export function coreSuggestions(nodes, lists, { addShare = 0.6, dropShare = 0.5, ignored = [] } = {}) {
  const core = nodes.find(n => n.kind === 'core');
  const builds = nodes.filter(n => n.kind === 'build' && n.status !== 'retired');
  if (!core || builds.length < 2) return { add: [], drop: [], builds: builds.length };
  const skip = new Set(ignored);
  const coreMain = lists.get(core.id)?.main ?? {};
  const mains = builds.map(b => ({ id: b.id, main: lists.get(b.id)?.main ?? {} }));
  const total = mains.length;

  const plays = new Map(); // card → [{ nodeId, qty }]
  for (const { id: nodeId, main } of mains) {
    for (const [id, q] of Object.entries(main)) {
      if (!plays.has(id)) plays.set(id, []);
      plays.get(id).push({ nodeId, qty: q });
    }
  }
  const add = [];
  for (const [id, ps] of plays) {
    if (skip.has(`add:${id}`) || ps.length < 2 || ps.length / total < addShare) continue;
    const common = Math.min(...ps.map(p => p.qty));
    const have = coreMain[id] ?? 0;
    if (common > have) add.push({ id, n: ps.length, total, have, qty: common, nodeIds: ps.map(p => p.nodeId) });
  }
  const drop = [];
  for (const [id, cq] of Object.entries(coreMain)) {
    if (skip.has(`drop:${id}`)) continue;
    const short = mains.filter(m => (m.main[id] ?? 0) < cq);
    if (short.length < 2 || short.length / total < dropShare) continue;
    const floor = Math.min(...mains.map(m => m.main[id] ?? 0));
    drop.push({ id, n: short.length, total, have: cq, qty: floor, nodeIds: short.map(m => m.id) });
  }
  const order = (a, b) => b.n / b.total - a.n / a.total || b.n - a.n;
  return { add: add.sort(order), drop: drop.sort(order), builds: total };
}

/**
 * Everything else worth flagging about a build tree, as a list of
 * { kind, tone: 'warn' | 'info' | 'good', text, nodeIds, other? }:
 *  - flex:   how much room the core leaves (warns when ≥ 90% of the deck)
 *  - size:   a build whose main deck isn't at the target size
 *  - orphan: a build with no parent (nothing to diff it against)
 *  - twins:  two active builds that differ by ≤ 2 cards
 *  - best:   the best record, once builds have ≥ 3 matches each
 *  - untested: a Ready build with no matches logged
 */
export function treeInsights(nodes, lists, { mainMax, records = new Map(), count = countZone } = {}) {
  const out = [];
  const core = nodes.find(n => n.kind === 'core');
  const builds = nodes.filter(n => n.kind === 'build');
  const active = builds.filter(n => n.status !== 'retired');
  const name = (n) => n.name || 'Untitled';
  if (core && mainMax) {
    const size = count(lists.get(core.id)?.main);
    const flex = mainMax - size;
    out.push(flex <= Math.ceil(mainMax * 0.1)
      ? { kind: 'flex', tone: 'warn', text: `The core is ${size} of ${mainMax} cards — only ${Math.max(0, flex)} flex slot${flex === 1 ? '' : 's'} for builds to differ.`, nodeIds: [core.id] }
      : { kind: 'flex', tone: 'info', text: `Core ${size} · ${flex} flex slots for each build.`, nodeIds: [core.id] });
  }
  const offSize = mainMax ? active.map(b => ({ b, n: count(lists.get(b.id)?.main) })).filter(x => x.n !== mainMax) : [];
  if (offSize.length === 1) {
    out.push({ kind: 'size', tone: 'warn', text: `${name(offSize[0].b)} has ${offSize[0].n}/${mainMax} main-deck cards.`, nodeIds: [offSize[0].b.id] });
  } else if (offSize.length > 1) {
    const list = offSize.map(x => `${name(x.b)} (${x.n})`);
    out.push({ kind: 'size', tone: 'warn', text: `${offSize.length} builds aren't at ${mainMax} main-deck cards: ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}.`, nodeIds: offSize.map(x => x.b.id) });
  }
  for (const b of active) {
    if (!(b.parents ?? []).some(p => nodes.some(x => x.id === p && x.kind !== 'note'))) {
      out.push({ kind: 'orphan', tone: 'info', text: `${name(b)} isn't linked to the core or another build.`, nodeIds: [b.id] });
    }
  }
  // Near-duplicates: the 3 closest pairs at most, so a big tree stays readable.
  const twins = [];
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const d = diffLists(lists.get(active[i].id), lists.get(active[j].id));
      const swaps = d.main.adds.reduce((s, [, q]) => s + q, 0) + d.main.cuts.reduce((s, [, q]) => s + q, 0);
      if (swaps <= 2) twins.push({ a: active[i], b: active[j], swaps });
    }
  }
  twins.sort((x, y) => x.swaps - y.swaps).slice(0, 3).forEach(({ a, b, swaps }) => out.push({
    kind: 'twins', tone: 'info', nodeIds: [a.id, b.id], text: swaps === 0
      ? `${name(a)} and ${name(b)} have the same main deck — merge them or retire one?`
      : `${name(a)} and ${name(b)} differ by only ${swaps} card${swaps === 1 ? '' : 's'}.`,
  }));
  const tested = active.map(b => ({ b, r: records.get(b.id) })).filter(x => x.r && x.r.w + x.r.l >= 3);
  if (tested.length >= 2) {
    tested.sort((a, b) => b.r.pct - a.r.pct || (b.r.w + b.r.l) - (a.r.w + a.r.l));
    const top = tested[0];
    const avg = Math.round(tested.reduce((s, x) => s + x.r.pct, 0) / tested.length);
    if (top.r.pct > avg) out.push({ kind: 'best', tone: 'good', text: `${name(top.b)} wins ${top.r.pct}% (${recordText(top.r)}) — your tested builds average ${avg}%.`, nodeIds: [top.b.id] });
  }
  for (const b of active) {
    if (b.status === 'ready' && !records.get(b.id)) out.push({ kind: 'untested', tone: 'info', text: `${name(b)} is marked Ready but has no matches logged.`, nodeIds: [b.id] });
  }
  const rank = { good: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

// ── Versions ────────────────────────────────────────────────────────────
export const VERSION_MAX = 20;

const zoneKey = (m) => Object.entries(m || {}).filter(([, q]) => q > 0).sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, q]) => `${id}:${q}`).join(',');
/** True when two lists hold the same cards in every zone. */
export function sameList(a, b) {
  if (!a || !b) return a === b;
  return [...ZONES, 'runes'].every(z => zoneKey(a[z]) === zoneKey(b[z])) && (a.championId ?? null) === (b.championId ?? null);
}

/** A node with `list` saved as its newest version (skipped if unchanged). */
export function withVersion(node, list, label = '') {
  if (!node || node.kind === 'note' || !list) return node;
  const history = node.history ?? [];
  const last = history[history.length - 1];
  if (last && sameList(last.list, list)) return label && !last.label ? { ...node, history: [...history.slice(0, -1), { ...last, label }] } : node;
  const v = { id: buildUid(), ts: Date.now(), label, list: { ...list, main: copyMap(list.main), sideboard: copyMap(list.sideboard), bench: copyMap(list.bench), runes: copyMap(list.runes) } };
  return { ...node, history: [...history, v].slice(-VERSION_MAX) };
}

/** Replace a node's cards — the live zones when it's the loaded node. */
export function setNodeList(deck, nodeId, list) {
  const b = deck.builds;
  if (b.activeId === nodeId) {
    return {
      ...deck,
      main: copyMap(list.main), sideboard: copyMap(list.sideboard), bench: copyMap(list.bench),
      runes: list.runes ? copyMap(list.runes) : deck.runes, championId: list.championId ?? null,
    };
  }
  return { ...deck, builds: { ...b, nodes: b.nodes.map(n => (n.id === nodeId ? { ...n, list: { ...list } } : n)) } };
}

/**
 * Fold build `fromId` into `intoId`: children re-parent, matches and siding
 * plans move over, notes are appended, and `from`'s last list is kept as a
 * version of `into` so nothing is lost. `into` keeps its own cards.
 */
export function mergeBuilds(deck, fromId, intoId) {
  const b = deck.builds;
  const from = b?.nodes.find(n => n.id === fromId);
  const into = b?.nodes.find(n => n.id === intoId);
  if (!from || !into || fromId === intoId || from.kind !== 'build' || into.kind === 'note') return deck;
  const fromList = nodeList(deck, from);
  let d = deck;
  if (b.activeId === fromId) {
    // Load `into` before `from` disappears.
    const L = into.list ?? {};
    d = {
      ...d,
      main: copyMap(L.main), sideboard: copyMap(L.sideboard), bench: copyMap(L.bench),
      runes: L.runes ? copyMap(L.runes) : d.runes, championId: L.championId ?? null,
      builds: { ...b, activeId: intoId },
    };
  }
  const notes = [into.notes, from.notes ? `— Merged from ${from.name} —\n${from.notes}` : ''].filter(Boolean).join('\n\n');
  const tags = [...new Set([...(into.tags ?? []), ...(from.tags ?? [])])];
  const nodes = d.builds.nodes
    .filter(n => n.id !== fromId)
    .map(n => {
      if (n.id === intoId) {
        const merged = withVersion({ ...n, history: [...(n.history ?? []), ...(from.history ?? [])].sort((x, y) => x.ts - y.ts).slice(-VERSION_MAX) }, fromList, `Merged from ${from.name}`);
        return { ...merged, notes, tags };
      }
      if (!n.parents?.includes(fromId)) return n;
      const parents = [...new Set(n.parents.map(p => (p === fromId ? intoId : p)))].filter(p => p !== n.id);
      return { ...n, parents };
    });
  return {
    ...d,
    matches: (d.matches ?? []).map(m => (m.buildId === fromId ? { ...m, buildId: intoId } : m)),
    siding: (d.siding ?? []).map(p => (p.buildId === fromId ? { ...p, buildId: intoId } : p)),
    builds: { ...d.builds, nodes },
  };
}

// ── Tags ────────────────────────────────────────────────────────────────
const TAG_HUES = [25, 62, 95, 155, 200, 258, 305, 340];
/** A stable hue for a tag label. */
export function tagHue(label) {
  let h = 0;
  for (const ch of String(label).toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TAG_HUES[h % TAG_HUES.length];
}
/** Is this tag the "core" tag (which promotes a build instead of labelling it)? */
export const isCoreTag = (tag) => String(tag).trim().toLowerCase() === 'core';

/**
 * Make build `id` the core (the deck's main branch). The old core becomes an
 * ordinary build hanging off the new one, its children move across, and the
 * two swap places on the graph so the core stays on top.
 */
export function promoteToCore(builds, id) {
  const target = builds?.nodes.find(n => n.id === id);
  if (!target || target.kind !== 'build') return builds;
  const old = builds.nodes.find(n => n.kind === 'core');
  const nodes = builds.nodes.map(n => {
    if (n.id === id) {
      return {
        ...n, kind: 'core', parents: [], status: null,
        tags: (n.tags ?? []).filter(t => !isCoreTag(t)),
        ...(old ? { x: old.x, y: old.y } : {}),
      };
    }
    if (old && n.id === old.id) {
      return { ...n, kind: 'build', parents: [id], name: n.name === 'Core package' ? 'Previous core' : n.name, x: target.x, y: target.y };
    }
    if (!old || !(n.parents ?? []).includes(old.id)) return n;
    const parents = [...new Set(n.parents.map(p => (p === old.id ? id : p)))].filter(p => p !== n.id);
    return { ...n, parents };
  });
  return { ...builds, nodes };
}

export const allTags = (nodes) => [...new Set(nodes.flatMap(n => n.tags ?? []))].sort((a, b) => a.localeCompare(b));

/**
 * Win rate with and without each card that only some builds play, from
 * matches tagged with a build. A card needs `minGames` on both sides and a
 * gap of `minGap` points to be listed. Sorted by the gap, best first.
 */
export function cardWinRates(nodes, lists, matches, { minGames = 3, minGap = 10 } = {}) {
  const ids = new Set(nodes.filter(n => n.kind !== 'note').map(n => n.id));
  const tagged = (matches ?? []).filter(m => m.buildId && ids.has(m.buildId));
  if (tagged.length < minGames * 2) return [];
  const cards = new Set();
  for (const m of tagged) for (const id of Object.keys(lists.get(m.buildId)?.main ?? {})) cards.add(id);
  const out = [];
  for (const id of cards) {
    const w = { w: 0, l: 0 }, wo = { w: 0, l: 0 };
    const withIds = new Set();
    for (const m of tagged) {
      const has = (lists.get(m.buildId)?.main?.[id] ?? 0) > 0;
      const r = has ? w : wo;
      if (has) withIds.add(m.buildId);
      if (m.result !== 'D') addResult(r, m.result); // draws say nothing about a card either way
    }
    const nW = w.w + w.l, nWo = wo.w + wo.l;
    if (nW < minGames || nWo < minGames) continue;
    const pW = Math.round((w.w / nW) * 100), pWo = Math.round((wo.w / nWo) * 100);
    if (Math.abs(pW - pWo) < minGap) continue;
    out.push({ id, with: { ...w, pct: pW }, without: { ...wo, pct: pWo }, gap: pW - pWo, nodeIds: [...withIds] });
  }
  return out.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
}

/** The whole tree as plain text: core first, then each build with its changes. */
export function treeText(nodes, lists, { deckName, decklistFor, nameOf, records = new Map(), statusLabel = {} }) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const lines = [`${deckName} — build tree`, ''];
  const rule = (t) => `=== ${t} ===`;
  const changeLines = (from, to) => {
    const d = diffLists(from, to);
    const out = [];
    for (const [z, label] of [['main', ''], ['sideboard', ' (SB)']]) {
      for (const [id, q] of d[z].adds) out.push(`+${q} ${nameOf(id)}${label}`);
      for (const [id, q] of d[z].cuts) out.push(`-${q} ${nameOf(id)}${label}`);
    }
    return out;
  };
  const core = nodes.find(n => n.kind === 'core');
  const order = [...(core ? [core] : []), ...nodes.filter(n => n.kind === 'build').sort((a, b) => a.y - b.y || a.x - b.x)];
  for (const n of order) {
    const L = lists.get(n.id);
    const parents = (n.parents ?? []).map(id => byId.get(id)).filter(p => p && p.kind !== 'note');
    const bits = [];
    if (n.status) bits.push(statusLabel[n.status] ?? n.status);
    const r = records.get(n.id);
    if (r) bits.push(recordText(r, '-'));
    lines.push(rule(`${n.kind === 'core' ? 'CORE · ' : ''}${n.name || 'Untitled'}${bits.length ? ` (${bits.join(', ')})` : ''}`));
    if (parents.length) lines.push(`Branches from: ${parents.map(p => p.name).join(', ')}`);
    if (n.notes?.trim()) lines.push(`Notes: ${n.notes.trim().replace(/\n+/g, ' / ')}`);
    if (parents[0]) {
      const ch = changeLines(lists.get(parents[0].id), L);
      if (ch.length) lines.push(`Changes vs ${parents[0].name}:`, ...ch.map(c => `  ${c}`));
    }
    lines.push('', decklistFor(L), '');
  }
  const notes = nodes.filter(n => n.kind === 'note' && n.notes?.trim());
  if (notes.length) {
    lines.push(rule('Notes'));
    for (const n of notes) lines.push(`${n.name}: ${n.notes.trim().replace(/\n+/g, ' / ')}`);
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export { ZONES };

/**
 * How often each card is played across the builds (the core isn't a build, so
 * it only sets `core`). Retired builds are skipped unless asked for.
 * Returns { builds: [node], rows: [{ id, per, n, share, avg, avgPlayed, core, flag }] }:
 *  - per:       copies in each build, in `builds` order
 *  - share:     fraction of builds playing it (0–1)
 *  - avg:       copies averaged over every build, counting 0 where it's absent
 *  - avgPlayed: copies averaged over only the builds that play it
 *  - flag:      'missing' — played in `often`+ of 2+ builds but not in the core
 *               'more'    — in the core, but builds average at least half a copy more
 *               'rare'    — in the core, but under half of the builds play it
 */
export function playRates(nodes, lists, { sideboard = false, includeRetired = false, often = 0.6 } = {}) {
  const coreNode = nodes.find(n => n.kind === 'core');
  const coreMain = (coreNode && lists.get(coreNode.id)?.main) || {};
  const builds = nodes.filter(n => n.kind === 'build' && (includeRetired || n.status !== 'retired'));
  const total = builds.length;
  const counts = builds.map(b => {
    const L = lists.get(b.id);
    const m = { ...(L?.main || {}) };
    if (sideboard) for (const [id, q] of Object.entries(L?.sideboard || {})) m[id] = (m[id] ?? 0) + q;
    return m;
  });
  const ids = new Set([...Object.keys(coreMain), ...counts.flatMap(Object.keys)]);
  const rows = [...ids].map(id => {
    const per = counts.map(m => m[id] ?? 0);
    const n = per.filter(q => q > 0).length;
    const copies = per.reduce((a, b) => a + b, 0);
    const share = total ? n / total : 0;
    const avg = total ? copies / total : 0;
    const core = coreMain[id] ?? 0;
    const flag = total < 2 ? null
      : !core ? (n >= 2 && share >= often ? 'missing' : null)
      : share < 0.5 ? 'rare'
      : avg - core >= 0.5 ? 'more' : null;
    return { id, per, n, share, avg, avgPlayed: n ? copies / n : 0, core, flag };
  });
  return { builds, rows: rows.sort((a, b) => b.share - a.share || b.avg - a.avg) };
}
