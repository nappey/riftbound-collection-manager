// Share a whole build tree: the core, every build, notes and siding plans.
// Match results and the change log stay private. The payload goes in a link
// (#tree=…, see shareLink.js) or a .json file; either way it comes from
// someone else, so everything read back is checked before it's used.

export const TREE_VERSION = 1;
export const TREE_MAX_NODES = 80;

const ZONES = ['main', 'sideboard', 'bench'];
const nonZero = (m) => Object.fromEntries(Object.entries(m || {}).filter(([, q]) => q > 0));
const packList = (l) => ({
  ...Object.fromEntries(ZONES.map(z => [z, nonZero(l?.[z])])), runes: nonZero(l?.runes), championId: l?.championId ?? null,
});

/** `lists` maps node id → its current list (the loaded one lives on the deck). */
export function treePayload({ gameId, deck, identityIds, lists }) {
  return {
    v: TREE_VERSION, kind: 'build-tree', g: gameId, n: deck.name || 'Shared deck',
    id: identityIds, bl: deck.bonusLegendIds ?? [],
    a: deck.builds?.activeId ?? null,
    nodes: (deck.builds?.nodes ?? []).map(n => ({
      id: n.id, kind: n.kind, name: n.name, notes: n.notes ?? '', parents: n.parents ?? [],
      x: Math.round(n.x), y: Math.round(n.y),
      ...(n.tags?.length ? { tags: n.tags } : {}), ...(n.status ? { status: n.status } : {}),
      ...(n.kind === 'note' ? {} : { list: packList(lists.get(n.id)) }),
    })),
    siding: (deck.siding ?? []).map(p => ({ oppLegendId: p.oppLegendId, buildId: p.buildId ?? null, out: nonZero(p.out), in: nonZero(p.in) })),
    notes: deck.notes ?? '',
  };
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v) => (Number.isFinite(v) ? Math.max(-20000, Math.min(20000, v)) : 0);
function cleanMap(m, ok, max = 60) {
  const out = {};
  if (!m || typeof m !== 'object') return out;
  for (const [id, q] of Object.entries(m).slice(0, 400)) {
    if (id !== '__proto__' && ok(id) && Number.isInteger(q) && q > 0) out[id] = Math.min(q, max);
  }
  return out;
}

/**
 * A payload from a link or file → { name, identityIds, bonusLegendIds, builds,
 * siding, notes, skipped }, or null if it isn't a tree for this game. Node ids
 * are replaced with new ones from `newId`; unknown cards are dropped and counted.
 */
export function readTree(p, { gameId, hasCard, isFaction = () => true, newId }) {
  if (!p || p.v !== TREE_VERSION || p.kind !== 'build-tree' || p.g !== gameId || !Array.isArray(p.nodes)) return null;
  const missing = new Set();
  const known = (id) => { const ok = hasCard(id); if (!ok) missing.add(id); return ok; };
  const raw = p.nodes.filter(n => n && typeof n === 'object' && typeof n.id === 'string' && ['core', 'build', 'note'].includes(n.kind)).slice(0, TREE_MAX_NODES);
  const ids = new Map(raw.map(n => [n.id, newId()]));
  let hasCore = false;
  const nodes = raw.map(n => {
    const kind = n.kind === 'core' && hasCore ? 'build' : n.kind; // one core only
    if (kind === 'core') hasCore = true;
    const node = {
      id: ids.get(n.id), kind, name: str(n.name, 80), notes: str(n.notes, 4000),
      parents: kind === 'core' || !Array.isArray(n.parents) ? [] : [...new Set(n.parents.filter(x => typeof x === 'string' && x !== n.id && ids.has(x)).map(x => ids.get(x)))],
      x: num(n.x), y: num(n.y),
    };
    if (Array.isArray(n.tags)) node.tags = n.tags.filter(t => typeof t === 'string').slice(0, 12).map(t => t.slice(0, 30));
    if (typeof n.status === 'string' && /^[a-z]{2,16}$/.test(n.status)) node.status = n.status;
    if (kind !== 'note') {
      const l = n.list ?? {};
      node.list = {
        ...Object.fromEntries(ZONES.map(z => [z, cleanMap(l[z], known)])),
        runes: cleanMap(l.runes, isFaction),
        championId: typeof l.championId === 'string' && hasCard(l.championId) ? l.championId : null,
      };
    }
    return node;
  });
  const lists = nodes.filter(n => n.kind !== 'note');
  if (!lists.length) return null;
  breakLoops(nodes);
  const active = lists.find(n => n.id === ids.get(p.a)) ?? lists.find(n => n.kind === 'build') ?? lists[0];
  const legends = (v) => (Array.isArray(v) ? v.filter(id => typeof id === 'string' && hasCard(id)).slice(0, 8) : []);
  return {
    name: str(p.n, 120) || 'Shared deck',
    identityIds: legends(p.id), bonusLegendIds: legends(p.bl),
    builds: { activeId: active.id, nodes }, active,
    siding: (Array.isArray(p.siding) ? p.siding : []).slice(0, 80)
      .filter(s => s && typeof s.oppLegendId === 'string' && hasCard(s.oppLegendId))
      .map(s => ({ id: newId(), oppLegendId: s.oppLegendId, buildId: ids.get(s.buildId) ?? null, out: cleanMap(s.out, known), in: cleanMap(s.in, known) })),
    notes: str(p.notes, 4000),
    skipped: missing.size,
  };
}

// Drop any parent link that would make a build its own ancestor.
function breakLoops(nodes) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const reaches = (from, target, seen = new Set()) => {
    if (from === target) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (byId.get(from)?.parents ?? []).some(p => reaches(p, target, seen));
  };
  for (const n of nodes) {
    const keep = [];
    const all = n.parents;
    n.parents = keep;
    for (const p of all) if (!reaches(p, n.id)) keep.push(p);
  }
}
