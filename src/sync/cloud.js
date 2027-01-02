// Website sync: Supabase in place of the desktop app's sync file.
//
// `cloudApi` has the same shape as the Electron bridge (window.__electron__.sync),
// so SyncContext runs the same "last change wins" logic against either. The
// snapshot it stores is exactly the sync file's contents (see snapshot.js).
// Schema and access rules: supabase/schema.sql.
//
// Free-tier care (5 GB egress a month): reads check the small saved_at column
// first and only download a snapshot when it changed.
import { createClient } from '@supabase/supabase-js';
import * as project from './supabaseProject';
import { STATUSES } from '../utils/deckBuilds';
import { cleanLogo } from '../utils/teamLogo';
import { cleanAdded } from '../utils/teamEvents';
import { cleanResults, sharedResults } from '../utils/events';
import { cleanLive, LIVE_HOURS } from '../utils/liveMatch';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? project.SUPABASE_URL;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_KEY ?? project.SUPABASE_KEY;

// Linked-account marker: which account this browser's local data belongs to,
// so the first sign-in on a browser asks before mixing two sets of data.
const LINKED_KEY = 'card-manager-cloud-user';
// The Discord token whose server membership was last checked, so each sign-in checks once.
const CHECKED_KEY = 'card-manager-member-checked';
const LOGO_KEY = 'card-manager-team-logo'; // this browser's copy, so it shows at once
const POLL_MS = 60 * 1000;

export const supabase = typeof window !== 'undefined' && !window.__electron__
  ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' } })
  : null;

async function currentUser() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user ?? null;
}

const discordName = (user) => {
  const m = user?.user_metadata ?? {};
  return m.custom_claims?.global_name || m.full_name || m.name || '';
};

// Only pictures served by Discord itself are ever loaded.
export function discordPicture(url) {
  if (typeof url !== 'string' || !/^https:\/\/cdn\.discordapp\.com\/[\w./-]+$/.test(url)) return null;
  return `${url}?size=128`;
}

/** Whether someone is signed in on this browser, without asking the server. */
export const signedInHere = () => !!localStorage.getItem(LINKED_KEY);

// ── Sign-in ────────────────────────────────────────────────────

export async function signInWithDiscord() {
  const back = `${window.location.origin}${window.location.pathname}`;
  // `guilds` lets the site see which servers you're in, to check you're in ours.
  const { error } = await supabase.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo: back, scopes: 'identify email guilds' } });
  if (error) throw error;
}

export async function signOut() {
  await supabase.auth.signOut();
  localStorage.removeItem(LOGO_KEY);
  localStorage.removeItem(LINKED_KEY);
  localStorage.removeItem(CHECKED_KEY);
}

// ── What the team sees ─────────────────────────────────────────

// Other members get a trimmed copy (shared_data): collection, foils, trade lists and
// events you added by link, results of finished events (utils/events.js),
// plus only the decks marked Share — and of those only the list
// itself, not its change log, games played or notes. Its other builds go along
// only if the owner also turned on "Share builds" for that deck. Unshared
// decks, Merchant, opponent notes, price alerts and goals stay in user_data,
// which only its owner can read.
const SHARED_FIELDS = ['collection', 'foil', 'lf', 'uft', 'addedEvents'];
const DECK_FIELDS = ['id', 'name', 'updatedAt', 'sharedAt', 'legendId', 'legendIds', 'championId',
  'main', 'sideboard', 'bench', 'runes', 'tags', 'arts', 'description'];

export function sharedDecks(decks) {
  if (!Array.isArray(decks)) return [];
  return decks.filter((d) => d?.shared)
    .map((d) => ({
      ...Object.fromEntries(DECK_FIELDS.filter((k) => d[k] !== undefined).map((k) => [k, d[k]])),
      ...(d.shareBuilds && d.builds?.nodes?.length ? { builds: sharedBuilds(d.builds) } : {}),
    }));
}

// Names and lists only. The loaded build's list is the deck's own zones, so it
// isn't sent twice (the copy saved on its node is out of date anyway).
function sharedBuilds({ activeId, nodes }) {
  const kept = nodes.filter((n) => n.kind !== 'note');
  const ids = new Set(kept.map((n) => n.id));
  return {
    activeId: activeId ?? null,
    nodes: kept.map((n) => ({
      id: n.id, kind: n.kind, name: n.name, parents: (n.parents ?? []).filter((p) => ids.has(p)),
      ...(n.status ? { status: n.status } : {}),
      ...(n.id === activeId ? {} : { list: n.list }),
    })),
  };
}

export function sharedCopy(snap) {
  const games = {};
  for (const [gameId, data] of Object.entries(snap.games ?? {})) {
    games[gameId] = Object.fromEntries(SHARED_FIELDS.filter((k) => k in data).map((k) => [k, data[k]]));
    const decks = sharedDecks(data.decks);
    if (decks.length) games[gameId].decks = decks;
    const results = sharedResults(data.decks);
    if (results.length) games[gameId].results = results;
  }
  return { app: snap.app, format: snap.format, savedAt: snap.savedAt, deviceId: snap.deviceId, owner: { name: snap.owner?.name ?? '' }, games };
}

// ── Cleaning other people's data ───────────────────────────────
// Teammates' shared copies are written by other browsers,
// so only the expected shapes are kept: maps of card id → small whole number
// (or → true for the trade lists), decks with known fields, bounded text.

const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const okKey = (k) => typeof k === 'string' && k.length > 0 && k.length <= 64;
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v) => (Number.isFinite(v) ? v : 0);
const idOrNull = (v) => (okKey(v) ? v : null);
function cleanCounts(m, max) {
  if (!isMap(m)) return {};
  return Object.fromEntries(Object.entries(m).filter(([k, v]) => okKey(k) && Number.isInteger(v) && v > 0 && v <= max));
}
function cleanFlags(m) {
  if (!isMap(m)) return {};
  return Object.fromEntries(Object.entries(m).filter(([k, v]) => okKey(k) && v === true));
}
function cleanStrings(m) {
  if (!isMap(m)) return {};
  return Object.fromEntries(Object.entries(m).filter(([k, v]) => okKey(k) && okKey(v)));
}
function cleanDeck(d) {
  if (!isMap(d) || !okKey(d.id)) return null;
  return {
    id: d.id, name: text(d.name, 120), updatedAt: num(d.updatedAt), sharedAt: num(d.sharedAt),
    legendId: idOrNull(d.legendId), legendIds: Array.isArray(d.legendIds) ? d.legendIds.filter(okKey).slice(0, 4) : [],
    championId: idOrNull(d.championId),
    main: cleanCounts(d.main, 99), sideboard: cleanCounts(d.sideboard, 99), bench: cleanCounts(d.bench, 99),
    runes: cleanCounts(d.runes, 99), tags: cleanStrings(d.tags), arts: cleanStrings(d.arts),
    description: text(d.description, 4000),
    builds: cleanBuilds(d.builds),
  };
}
const MAX_BUILDS = 60;
function cleanBuilds(b) {
  if (!isMap(b) || !Array.isArray(b.nodes)) return null;
  const seen = new Set();
  const nodes = [];
  for (const n of b.nodes.slice(0, MAX_BUILDS)) {
    if (!isMap(n) || !okKey(n.id) || seen.has(n.id)) continue;
    seen.add(n.id);
    const list = isMap(n.list) ? n.list : {};
    nodes.push({
      id: n.id, kind: n.kind === 'core' ? 'core' : 'build', name: text(n.name, 120),
      parents: Array.isArray(n.parents) ? n.parents.filter(okKey).slice(0, 8) : [],
      status: STATUSES.some((s) => s.id === n.status) ? n.status : null,
      list: {
        main: cleanCounts(list.main, 99), sideboard: cleanCounts(list.sideboard, 99), bench: cleanCounts(list.bench, 99),
        runes: cleanCounts(list.runes, 99), championId: idOrNull(list.championId),
      },
    });
  }
  return nodes.length ? { activeId: seen.has(b.activeId) ? b.activeId : null, nodes } : null;
}
/** A teammate's shared copy → the same shape with only safe values. */
export function cleanShared(snap) {
  const games = {};
  for (const [gameId, g] of Object.entries(isMap(snap?.games) ? snap.games : {})) {
    if (!okKey(gameId) || !isMap(g)) continue;
    games[gameId] = {
      collection: cleanCounts(g.collection, 9999), foil: cleanCounts(g.foil, 9999),
      lf: cleanFlags(g.lf), uft: cleanFlags(g.uft), addedEvents: cleanAdded(g.addedEvents),
      results: cleanResults(g.results),
      decks: Array.isArray(g.decks) ? g.decks.slice(0, 200).map(cleanDeck).filter(Boolean) : [],
    };
  }
  return {
    app: snap?.app, format: snap?.format, savedAt: num(snap?.savedAt), deviceId: text(snap?.deviceId, 80),
    owner: { name: text(snap?.owner?.name, 60) }, games,
  };
}

// ── Sync api (same shape as the Electron bridge) ───────────────

let cache = { userId: null, savedAt: null, text: null };   // own snapshot
const friendCache = new Map();                              // userId → { savedAt, text }

export const cloudApi = supabase && {
  cloud: true,

  async getConfig() {
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user;
    if (!user) return { path: null, csvCopy: false };
    const info = { csvCopy: false, user: { id: user.id, name: discordName(user), avatar: discordPicture(user.user_metadata?.avatar_url) } };
    let check;
    try { check = await checkMembership(data.session); } catch (e) { return { ...info, path: null, member: false, memberError: e?.message ?? String(e) }; }
    // Not in the server (or the 30-day check ran out): signed in, but no syncing and no team.
    if (!check.member) return { ...info, path: null, member: false, memberExpired: check.expired };
    return {
      ...info,
      member: true,
      path: 'cloud',
      // First sign-in on this browser (or a different account than before).
      firstLink: localStorage.getItem(LINKED_KEY) !== user.id,
    };
  },

  markLinked(userId) { localStorage.setItem(LINKED_KEY, userId); },

  // → { text } of the stored snapshot, or null if this account has none yet.
  async read() {
    const user = await currentUser();
    if (!user) throw new Error('Signed out');
    const head = await supabase.from('user_data').select('saved_at').eq('user_id', user.id).maybeSingle();
    if (head.error) throw head.error;
    if (!head.data) return null;
    if (cache.userId === user.id && cache.savedAt === head.data.saved_at && cache.text) return { text: cache.text };
    const full = await supabase.from('user_data').select('snapshot, saved_at').eq('user_id', user.id).single();
    if (full.error) throw full.error;
    cache = { userId: user.id, savedAt: full.data.saved_at, text: JSON.stringify(full.data.snapshot) };
    return { text: cache.text };
  },

  async write(text) {
    const user = await currentUser();
    if (!user) throw new Error('Signed out');
    const snap = JSON.parse(text);
    const updated_at = new Date().toISOString();
    const [full, shared] = await Promise.all([
      supabase.from('user_data').upsert({
        user_id: user.id, snapshot: snap, saved_at: snap.savedAt, device_id: snap.deviceId, updated_at,
      }),
      supabase.from('shared_data').upsert({ user_id: user.id, snapshot: sharedCopy(snap), saved_at: snap.savedAt, updated_at }),
    ]);
    if (full.error) throw full.error;
    if (shared.error) throw shared.error;
    cache = { userId: user.id, savedAt: snap.savedAt, text };
  },

  // Page closing: a fire-and-forget save that outlives the page. Browsers cap
  // these at 64 KB in total, so the team's (small) copy goes first — so that,
  // say, unsharing a deck takes effect — then your full copy if it still fits.
  // → true if both were sent; null if the full copy waits for the next visit.
  writeNow(snapText) {
    try {
      const raw = localStorage.getItem(`sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`);
      const session = raw ? JSON.parse(raw) : null;
      if (!session?.access_token) return null;
      const snap = JSON.parse(snapText);
      const updated_at = new Date().toISOString();
      const send = (table, body) => fetch(`${SUPABASE_URL}/rest/v1/${table}?on_conflict=user_id`, {
        method: 'POST', keepalive: true, body,
        headers: {
          apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal',
        },
      });
      const shared = JSON.stringify({ user_id: session.user?.id, snapshot: sharedCopy(snap), saved_at: snap.savedAt, updated_at });
      const full = JSON.stringify({ user_id: session.user?.id, snapshot: snap, saved_at: snap.savedAt, device_id: snap.deviceId, updated_at });
      if (shared.length > 60000) return null;
      send('shared_data', shared);
      if (shared.length + full.length > 60000) return null;
      send('user_data', full);
      return true;
    } catch {
      return null;
    }
  },

  // → [{ file: userId, text, name, avatar }] for every other member with saved data
  // (their trimmed shared copy; row-level security returns only members'). Names
  // and pictures are Discord's, from their profile.
  async readFriends() {
    const user = await currentUser();
    if (!user) return [];
    const [heads, members] = await Promise.all([
      supabase.from('shared_data').select('user_id, saved_at').neq('user_id', user.id), listMembers(),
    ]);
    if (heads.error) throw heads.error;
    const stale = heads.data.filter((h) => friendCache.get(h.user_id)?.savedAt !== h.saved_at).map((h) => h.user_id);
    if (stale.length) {
      const full = await supabase.from('shared_data').select('user_id, snapshot, saved_at').in('user_id', stale);
      if (full.error) throw full.error;
      for (const r of full.data) friendCache.set(r.user_id, { savedAt: r.saved_at, text: JSON.stringify(cleanShared(r.snapshot)) });
    }
    const ids = new Set(heads.data.map((h) => h.user_id));
    for (const id of friendCache.keys()) if (!ids.has(id)) friendCache.delete(id);
    const people = new Map(members.map((m) => [m.id, m]));
    return [...friendCache].map(([id, f]) => ({ file: id, text: f.text, name: people.get(id)?.name ?? NO_NAME, avatar: people.get(id)?.avatar ?? null }));
  },

  // Another device saved: checked on a timer while the page is visible.
  onFileChanged(cb) {
    const id = setInterval(() => { if (document.visibilityState === 'visible') cb(); }, POLL_MS);
    return () => clearInterval(id);
  },

  // "Choose a sync file" becomes "sign in".
  async choose() { await signInWithDiscord(); return null; },
  async disable() { await signOut(); cache = { userId: null, savedAt: null, text: null }; friendCache.clear(); return { path: null, csvCopy: false }; },
  async setCsvCopy() { return this.getConfig(); },

  // The week's events teammates are signed up for, from the site's own server (functions/events.js).
  // ask: { ids } for just those events, { started: ids } for everyone's rounds at the ones that have started.
  async teamEvents(ask = {}) {
    const { data } = await supabase.auth.getSession();
    const res = await fetch('/events', { method: 'POST', headers: { authorization: `Bearer ${data.session?.access_token}`, 'content-type': 'application/json' }, body: JSON.stringify(ask) });
    if (!res.ok) throw new Error(`events: HTTP ${res.status}`);
    return res.json();
  },
};

// ── Membership ─────────────────────────────────────────────────

// Right after a Discord sign-in the session carries Discord's own token; the
// database uses it once to ask Discord whether you're in the server
// (verify_membership in schema.sql). Later visits read the stored answer,
// which counts for 30 days. → { member, expired }
const MEMBER_DAYS = 30;
async function checkMembership(session) {
  const token = session.provider_token;
  const tag = token ? token.slice(-12) : null;
  if (token && localStorage.getItem(CHECKED_KEY) !== tag) {
    const { data, error } = await supabase.rpc('verify_membership', { provider_token: token });
    if (error) throw error;
    localStorage.setItem(CHECKED_KEY, tag);
    return { member: data === true, expired: false };
  }
  const { data, error } = await supabase.from('profiles').select('member, member_checked_at').eq('id', session.user.id).maybeSingle();
  if (error) throw error;
  const fresh = !!data?.member_checked_at && Date.now() - Date.parse(data.member_checked_at) < MEMBER_DAYS * 86400e3;
  return { member: !!data?.member && fresh, expired: !!data?.member && !fresh };
}

// ── Profile + team ─────────────────────────────────────────────

const NO_NAME = 'Team member'; // never an account id

/** Everyone else in the server who has signed in, as Discord knows them → [{ id, name, avatar }] */
export async function listMembers() {
  const user = await currentUser();
  if (!user) return [];
  const read = (fields) => supabase.from('profiles').select(fields).eq('member', true).neq('id', user.id);
  let { data, error } = await read('id, display_name, avatar_url');
  // 42703: schema.sql hasn't been re-run since pictures were added.
  if (error?.code === '42703') ({ data, error } = await read('id, display_name'));
  if (error) throw error;
  return data.map((r) => ({ id: r.id, name: r.display_name || NO_NAME, avatar: discordPicture(r.avatar_url) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ── Comments and card suggestions on shared decks ──────────────
// Rules (who may read, write, delete and accept) live in schema.sql.

const POST_FIELDS = 'id, owner_id, game_id, deck_id, build_id, author_id, body, cards, status, created_at';
// Schema.sql hasn't been re-run since this was added: say so instead of a raw error.
const postError = (error) => Object.assign(new Error(error.message), { notSetUp: ['PGRST205', 'PGRST202', '42P01'].includes(error.code) });

const cleanChanges = (m) => (isMap(m)
  ? Object.fromEntries(Object.entries(m).filter(([k, v]) => okKey(k) && Number.isInteger(v) && v !== 0 && Math.abs(v) <= 12))
  : {});
/** A deck_posts row → { id, buildId, authorId, body, cards, status, at }; written by someone else, so cleaned. */
export function cleanPost(r) {
  return {
    id: r.id, buildId: idOrNull(r.build_id), authorId: r.author_id, body: text(r.body, 1000),
    cards: isMap(r.cards) ? { main: cleanChanges(r.cards.main), sideboard: cleanChanges(r.cards.sideboard) } : null,
    status: ['accepted', 'declined'].includes(r.status) ? r.status : 'open',
    at: Date.parse(r.created_at) || 0,
  };
}

/** One deck's posts, newest first. */
export async function listPosts(ownerId, gameId, deckId) {
  const { data, error } = await supabase.from('deck_posts').select(POST_FIELDS)
    .eq('owner_id', ownerId).eq('game_id', gameId).eq('deck_id', deckId)
    .order('created_at', { ascending: false }).limit(300);
  if (error) throw postError(error);
  return data.map(cleanPost);
}

/** The newest posts on any shared deck → cleaned posts with ownerId and deckId. */
export async function listRecentPosts(gameId, limit = 20) {
  const { data, error } = await supabase.from('deck_posts').select(POST_FIELDS)
    .eq('game_id', gameId).order('created_at', { ascending: false }).limit(limit);
  if (error) throw postError(error);
  return data.map((r) => ({ ...cleanPost(r), ownerId: r.owner_id, deckId: text(r.deck_id, 80) }));
}

/** How busy each deck is → Map of "ownerId/deckId" → { comments, open } (open suggestions). */
export async function countPosts(gameId) {
  const { data, error } = await supabase.from('deck_posts').select('owner_id, deck_id, kind, status')
    .eq('game_id', gameId).order('created_at', { ascending: false }).limit(1000);
  if (error) throw postError(error);
  const out = new Map();
  for (const r of data) {
    const key = `${r.owner_id}/${r.deck_id}`;
    const n = out.get(key) ?? { comments: 0, open: 0 };
    if (r.kind === 'comment') n.comments += 1;
    else if (r.status === 'open') n.open += 1;
    out.set(key, n);
  }
  return out;
}

/** Deck ids (one per suggestion) of other people's open suggestions on your decks. */
export async function listWaiting(gameId) {
  const user = await currentUser();
  if (!user) return [];
  const { data, error } = await supabase.from('deck_posts').select('deck_id')
    .eq('owner_id', user.id).eq('game_id', gameId).eq('kind', 'suggestion').eq('status', 'open').neq('author_id', user.id).limit(100);
  if (error) throw postError(error);
  return data.map((r) => r.deck_id);
}

export async function addPost({ ownerId, gameId, deckId, buildId = null, body = '', cards = null }) {
  const user = await currentUser();
  if (!user) throw new Error('Signed out');
  const { data, error } = await supabase.from('deck_posts').insert({
    owner_id: ownerId, game_id: gameId, deck_id: deckId, build_id: buildId, author_id: user.id, body: body.trim(), cards,
  }).select(POST_FIELDS).single();
  if (error) {
    // 42501: refused by the access rules, which only allow posting on shared decks.
    throw error.code === '42501' ? new Error('This deck isn\'t shared right now, or your change hasn\'t synced yet.') : postError(error);
  }
  return cleanPost(data);
}

export async function deletePost(id) {
  const { error } = await supabase.from('deck_posts').delete().eq('id', id);
  if (error) throw postError(error);
}

/** Owner only. → false if someone (or another tab) already answered it. */
export async function resolveSuggestion(id, status) {
  const { data, error } = await supabase.rpc('resolve_suggestion', { post: id, new_status: status });
  if (error) throw postError(error);
  return data === status;
}

// ── Alerts for followed events ─────────────────────────────────

async function call(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw postError(error);
  return data;
}
export const pushKey = () => call('push_key');
export const savePushDevice = ({ endpoint, p256dh, auth }) => call('save_push_device', { endpoint, p256dh, auth });
export const dropPushDevice = (endpoint) => call('drop_push_device', { endpoint });
/** followed: { event id: when it starts } */
export const sendFollows = (followed) => call('set_follows', { events: followed });

// ── Live matches ───────────────────────────────────────────────

/** Everyone playing an event right now, you included → [cleanLive()], most recent first. */
export async function listLive(gameId) {
  const { data, error } = await supabase.from('live_matches').select('*').eq('game_id', gameId)
    .gt('updated_at', new Date(Date.now() - LIVE_HOURS * 3600e3).toISOString()).order('updated_at', { ascending: false }).limit(100);
  if (error) throw postError(error);
  return data.map(cleanLive);
}

// ── Team logo ──────────────────────────────────────────────────

const keepLogo = (logo) => { try { localStorage.setItem(LOGO_KEY, JSON.stringify(logo)); } catch { /* storage full: downloaded again next time */ } return logo; };

/** This browser's copy → { image, by, at } or null. */
export function keptLogo() {
  try {
    const l = JSON.parse(localStorage.getItem(LOGO_KEY));
    return l ? { image: cleanLogo(l.image), by: idOrNull(l.by), at: l.at } : null;
  } catch { return null; }
}

/** The team's logo → { image (null: none), by, at }. Only downloads the picture when it has changed. */
export async function readTeamLogo() {
  const head = await supabase.from('team_logo').select('updated_at').maybeSingle();
  if (head.error) throw postError(head.error);
  if (!head.data) return keepLogo({ image: null, by: null, at: null });
  const kept = keptLogo();
  if (kept?.at === head.data.updated_at) return kept;
  const { data, error } = await supabase.from('team_logo').select('image, updated_by, updated_at').single();
  if (error) throw postError(error);
  return keepLogo({ image: cleanLogo(data.image), by: data.updated_by, at: data.updated_at });
}

/** Change it for everyone; null takes it down. → the logo as saved */
export async function saveTeamLogo(image) {
  const { error } = await supabase.from('team_logo').upsert({ id: true, image });
  if (error) throw postError(error);
  return readTeamLogo();
}

/** Put up your status (liveStatus()), or take it down with null. */
export async function sendLive(s) {
  const user = await currentUser();
  if (!user) throw Object.assign(new Error('Signed out'), { final: true });
  const table = supabase.from('live_matches');
  const { error } = await (s ? table.upsert({
    user_id: user.id, game_id: s.gameId, event_name: s.event, round: s.round, wins: s.wins, losses: s.losses,
    legend_id: s.legendId, opp_id: s.oppId, best_of: s.bestOf, games: s.games, playing: s.playing, me: s.me, them: s.them, turn: s.turn,
  }) : table.delete().eq('user_id', user.id));
  // A code means the database refused it (not set up, or not a member): the same again won't help.
  if (error) throw Object.assign(postError(error), { final: !!error.code });
}
