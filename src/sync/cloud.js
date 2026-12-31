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

// Public values — the publishable key only allows what the row-level security
// rules in schema.sql permit. Never put the service_role key here.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? 'https://wubjlzegddcghzudqulp.supabase.co';
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_KEY ?? 'sb_publishable_Ptco7XVAUzP_YIN5v4yfvQ_Oa_kuvSL';

// Linked-account marker: which account this browser's local data belongs to,
// so the first sign-in on a browser asks before mixing two sets of data.
const LINKED_KEY = 'card-manager-cloud-user';
// The Discord token whose server membership was last checked, so each sign-in checks once.
const CHECKED_KEY = 'card-manager-member-checked';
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

// ── Sign-in ────────────────────────────────────────────────────

export async function signInWithDiscord() {
  const back = `${window.location.origin}${window.location.pathname}`;
  // `guilds` lets the site see which servers you're in, to check you're in ours.
  const { error } = await supabase.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo: back, scopes: 'identify email guilds' } });
  if (error) throw error;
}

export async function signOut() {
  await supabase.auth.signOut();
  localStorage.removeItem(LINKED_KEY);
  localStorage.removeItem(CHECKED_KEY);
}

// ── What the team sees ─────────────────────────────────────────

// Other members get a trimmed copy (shared_data): collection, foils and trade lists,
// plus only the decks marked Share — and of those only the list
// itself, not its change log, games played or build variations. Unshared
// decks, Merchant, opponent notes, price alerts and goals stay in user_data,
// which only its owner can read.
const SHARED_FIELDS = ['collection', 'foil', 'lf', 'uft'];
const DECK_FIELDS = ['id', 'name', 'updatedAt', 'sharedAt', 'legendId', 'legendIds', 'championId',
  'main', 'sideboard', 'bench', 'runes', 'tags', 'arts', 'description'];

export function sharedDecks(decks) {
  if (!Array.isArray(decks)) return [];
  return decks.filter((d) => d?.shared)
    .map((d) => Object.fromEntries(DECK_FIELDS.filter((k) => d[k] !== undefined).map((k) => [k, d[k]])));
}

export function sharedCopy(snap) {
  const games = {};
  for (const [gameId, data] of Object.entries(snap.games ?? {})) {
    games[gameId] = Object.fromEntries(SHARED_FIELDS.filter((k) => k in data).map((k) => [k, data[k]]));
    const decks = sharedDecks(data.decks);
    if (decks.length) games[gameId].decks = decks;
  }
  return { app: snap.app, format: snap.format, savedAt: snap.savedAt, deviceId: snap.deviceId, owner: { name: snap.owner?.name ?? '' }, games };
}

// ── Cleaning other people's data ───────────────────────────────
// Teammates' shared copies and trade requests are written by other browsers,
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
  };
}
/** A teammate's shared copy → the same shape with only safe values. */
export function cleanShared(snap) {
  const games = {};
  for (const [gameId, g] of Object.entries(isMap(snap?.games) ? snap.games : {})) {
    if (!okKey(gameId) || !isMap(g)) continue;
    games[gameId] = {
      collection: cleanCounts(g.collection, 9999), foil: cleanCounts(g.foil, 9999),
      lf: cleanFlags(g.lf), uft: cleanFlags(g.uft),
      decks: Array.isArray(g.decks) ? g.decks.slice(0, 200).map(cleanDeck).filter(Boolean) : [],
    };
  }
  return {
    app: snap?.app, format: snap?.format, savedAt: num(snap?.savedAt), deviceId: text(snap?.deviceId, 80),
    owner: { name: text(snap?.owner?.name, 60) }, games,
  };
}
/** Trade quantities: whole numbers 1–99 only (schema.sql enforces the same). */
export const cleanTradeCards = (m) => cleanCounts(m, 99);

// ── Sync api (same shape as the Electron bridge) ───────────────

let cache = { userId: null, savedAt: null, text: null };   // own snapshot
const friendCache = new Map();                              // userId → { savedAt, text }
let lastName = null;

export const cloudApi = supabase && {
  cloud: true,

  async getConfig() {
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user;
    if (!user) return { path: null, csvCopy: false };
    const info = { csvCopy: false, user: { id: user.id, name: discordName(user), avatar: user.user_metadata?.avatar_url ?? null } };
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
    // The team sees this name on trades and in the member list.
    const name = snap.owner?.name?.trim();
    if (name && name !== lastName) {
      const res = await supabase.from('profiles').update({ display_name: name.slice(0, 60) }).eq('id', user.id);
      if (!res.error) lastName = name;
    }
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

  // → [{ file: userId, text }] for every other member with saved data
  // (their trimmed shared copy; row-level security returns only members').
  async readFriends() {
    const user = await currentUser();
    if (!user) return [];
    const heads = await supabase.from('shared_data').select('user_id, saved_at').neq('user_id', user.id);
    if (heads.error) throw heads.error;
    const stale = heads.data.filter((h) => friendCache.get(h.user_id)?.savedAt !== h.saved_at).map((h) => h.user_id);
    if (stale.length) {
      const full = await supabase.from('shared_data').select('user_id, snapshot, saved_at').in('user_id', stale);
      if (full.error) throw full.error;
      for (const r of full.data) friendCache.set(r.user_id, { savedAt: r.saved_at, text: JSON.stringify(cleanShared(r.snapshot)) });
    }
    const ids = new Set(heads.data.map((h) => h.user_id));
    for (const id of friendCache.keys()) if (!ids.has(id)) friendCache.delete(id);
    return [...friendCache].map(([id, f]) => ({ file: id, text: f.text }));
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

export async function getMyProfile() {
  const user = await currentUser();
  if (!user) return null;
  const { data, error } = await supabase.from('profiles').select('display_name, member').eq('id', user.id).maybeSingle();
  if (error) throw error;
  return data;
}

/** Everyone else in the server who has signed in → [{ id, name }] */
export async function listMembers() {
  const user = await currentUser();
  if (!user) return [];
  const { data, error } = await supabase.from('profiles').select('id, display_name').eq('member', true).neq('id', user.id);
  if (error) throw error;
  return data.map((r) => ({ id: r.id, name: r.display_name || 'Unnamed' })).sort((a, b) => a.name.localeCompare(b.name));
}

// ── Trade requests ─────────────────────────────────────────────

/**
 * → [{ id, from, to, incoming, gameId, wants, offers, message, status, createdAt, updatedAt }]
 * `wants` is what the sender asks for, `offers` what the sender gives.
 */
export async function listTrades() {
  const user = await currentUser();
  if (!user) return [];
  const { data, error } = await supabase.from('trade_requests')
    .select('id, from_user, to_user, game_id, wants, offers, message, status, created_at, updated_at')
    .order('updated_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return data.map((t) => ({
    id: t.id, from: t.from_user, to: t.to_user, incoming: t.to_user === user.id,
    gameId: t.game_id, wants: cleanTradeCards(t.wants), offers: cleanTradeCards(t.offers), message: text(t.message, 500),
    status: t.status, createdAt: Date.parse(t.created_at), updatedAt: Date.parse(t.updated_at),
  }));
}

export async function sendTrade({ to, gameId, wants = {}, offers = {}, message = '' }) {
  const user = await currentUser();
  if (!user) throw new Error('Signed out');
  const clean = (m) => Object.fromEntries(Object.entries(m).filter(([, q]) => q > 0).map(([id, q]) => [id, Math.min(99, Math.round(q))]));
  const { error } = await supabase.from('trade_requests').insert({
    from_user: user.id, to_user: to, game_id: gameId, wants: clean(wants), offers: clean(offers), message: message.slice(0, 500),
  });
  if (error) throw error;
}

/** → the new status, or 'not_allowed' / 'not_found' */
export async function setTradeStatus(id, status) {
  const { data, error } = await supabase.rpc('set_trade_status', { trade: id, new_status: status });
  if (error) throw error;
  return data;
}

export async function clearTrade(id) {
  const { error } = await supabase.from('trade_requests').delete().eq('id', id);
  if (error) throw error;
}
