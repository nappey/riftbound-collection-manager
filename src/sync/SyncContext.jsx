import { signOffPush } from '../social/push';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildSnapshot, applySnapshot, parseSnapshot, getDeviceId, readMeta, writeMeta,
  saveBackup, hasBackup, restoreBackup, getDisplayName, setDisplayName as storeDisplayName, parseFriend, hasLocalData, clearLocalData,
} from './snapshot';
import { cloudApi } from './cloud';

// Device sync: every game's data is mirrored to one JSON file the user picks
// (normally in a Google Drive / iCloud / Dropbox folder). Edits are saved to
// it after a short debounce; when another device's newer save shows up, it
// replaces local data (after backing it up) and `dataVersion` bumps so the
// app remounts and re-reads localStorage. Last change wins.
//
// Friends: other people's sync files in the same (shared) folder are read
// read-only and exposed as `friends`, refreshed on focus and every minute.
//
// On the website the same logic runs against Supabase (cloud.js) instead of a
// file: signing in with Discord takes the place of choosing a sync file, and
// accepted friends take the place of the shared folder.

const SyncContext = createContext(null);

// eslint-disable-next-line react-refresh/only-export-components
export function useSync() {
  return useContext(SyncContext);
}

const SAVE_DELAY = 1500;
const FRIENDS_REFRESH = 60 * 1000;

export function SyncProvider({ children }) {
  const api = typeof window !== 'undefined' ? window.__electron__?.sync ?? cloudApi ?? null : null;
  const [deviceId] = useState(getDeviceId);
  const [config, setConfigState] = useState(null);           // { path, csvCopy }
  const [status, setStatus] = useState('idle');              // idle | saving | saved | loaded | error
  const [error, setError] = useState(null);
  const [lastSyncAt, setLastSyncAt] = useState(() => {
    const m = readMeta();
    return Math.max(m.lastSavedAt ?? 0, m.lastAppliedAt ?? 0) || null;
  });
  const [dataVersion, setDataVersion] = useState(0);
  const [backupAvailable, setBackupAvailable] = useState(hasBackup);
  // Set when the user picks an existing sync file: load it, or replace it?
  const [pendingChoice, setPendingChoice] = useState(null);
  const [displayName, setDisplayNameState] = useState(getDisplayName);
  const [friends, setFriends] = useState([]);
  // True once the startup sync has run (or there's nothing to sync), so
  // consumers that push data elsewhere don't send a stale pre-sync copy.
  const [startupDone, setStartupDone] = useState(!api);
  // Bumps whenever local data is replaced wholesale — another device's
  // snapshot loaded (at = its savedAt) or a load undone (at = now).
  const [dataReplaced, setDataReplaced] = useState(null); // { at, seq }

  const configRef = useRef(null);
  const timer = useRef(null);
  const dirtyAt = useRef(0);       // time of the oldest unsaved local edit
  const busy = useRef(false);
  const choosing = useRef(false);  // a "which data to keep?" question is open: don't save over either side
  const csvWriter = useRef(null);  // set by the open game: writes its CSV copy

  const setConfig = useCallback((cfg) => {
    configRef.current = cfg;
    setConfigState(cfg);
  }, []);

  const fail = useCallback((err) => {
    setStatus('error');
    // Drop Electron's "Error invoking remote method 'sync:read': Error:" prefix.
    setError(String(err?.message ?? err).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, ''));
  }, []);

  const save = useCallback(async () => {
    clearTimeout(timer.current);
    timer.current = null;
    if (!api || !configRef.current?.path || choosing.current) return;
    setStatus('saving');
    try {
      const snap = buildSnapshot(deviceId);
      await api.write(JSON.stringify(snap, null, 1));
      writeMeta({ lastSavedAt: snap.savedAt });
      dirtyAt.current = 0;
      if (configRef.current.csvCopy) await csvWriter.current?.();
      setStatus('saved');
      setLastSyncAt(snap.savedAt);
      setError(null);
      return true;
    } catch (err) {
      fail(err);
      return false;
    }
  }, [api, deviceId, fail]);

  const scheduleSave = useCallback(() => {
    if (!api || !configRef.current?.path) return;
    if (!dirtyAt.current) dirtyAt.current = Date.now();
    clearTimeout(timer.current);
    timer.current = setTimeout(save, SAVE_DELAY);
  }, [api, save]);

  const load = useCallback((snap) => {
    clearTimeout(timer.current);
    timer.current = null;
    dirtyAt.current = 0;
    saveBackup(deviceId);
    applySnapshot(snap);
    setDisplayNameState(getDisplayName()); // the file carries our name too
    writeMeta({ lastAppliedAt: snap.savedAt });
    setBackupAvailable(true);
    setDataVersion((v) => v + 1);
    setDataReplaced((r) => ({ at: snap.savedAt, seq: (r?.seq ?? 0) + 1 }));
    setStatus('loaded');
    setLastSyncAt(snap.savedAt);
    setError(null);
  }, [deviceId]);

  // Compare the file with local data and move whichever is newer.
  const reconcile = useCallback(async () => {
    if (!api || !configRef.current?.path || busy.current || choosing.current) return;
    busy.current = true;
    try {
      const file = await api.read();
      const snap = file ? parseSnapshot(file.text) : null;
      if (file && !snap) throw new Error("The sync file isn't a Card Manager sync file.");
      const meta = readMeta();
      const seen = Math.max(meta.lastAppliedAt ?? 0, meta.lastSavedAt ?? 0);
      const theirsIsNewer = snap && snap.deviceId !== deviceId && snap.savedAt > seen
        && !(dirtyAt.current && dirtyAt.current > snap.savedAt);
      if (theirsIsNewer) {
        load(snap);
      } else if (!snap || dirtyAt.current || snap.savedAt < (meta.lastSavedAt ?? 0)) {
        await save();
      } else {
        setStatus((s) => (s === 'error' ? 'idle' : s));
        setError(null);
      }
    } catch (err) {
      fail(err);
    } finally {
      busy.current = false;
    }
  }, [api, deviceId, load, save, fail]);

  const refreshFriends = useCallback(async () => {
    if (!api?.readFriends || !configRef.current?.path) { setFriends([]); return; }
    try {
      const files = await api.readFriends();
      const list = files.map(parseFriend)
        .filter((f) => f && f.deviceId !== deviceId) // skip stray copies of our own file
        .sort((a, b) => a.name.localeCompare(b.name));
      setFriends(list);
    } catch {
      /* folder unreachable — keep the last list */
    }
  }, [api, deviceId]);

  // Startup: load the config, then sync once.
  useEffect(() => {
    if (!api) return;
    let alive = true;
    api.getConfig().then(async (cfg) => {
      if (!alive) return;
      setConfig(cfg);
      if (cfg?.path && cfg.firstLink) {
        // First sign-in on this browser: a new account takes this browser's
        // data; an account with data replaces an empty browser; if both have
        // data, the person chooses (Settings shows the question).
        const file = await api.read();
        const snap = file ? parseSnapshot(file.text) : null;
        if (snap && hasLocalData()) {
          choosing.current = true;
          setPendingChoice(snap);
        } else if (!snap && api.cloud && hasLocalData()) {
          // An empty account, but this browser has data (maybe someone else's,
          // on a shared computer): ask before putting it in the account.
          choosing.current = true;
          setPendingChoice({ empty: true });
        } else {
          if (snap) load(snap); else await save();
          api.markLinked(cfg.user.id);
        }
        refreshFriends();
      } else if (cfg?.path) { refreshFriends(); await reconcile(); }
    }).catch(fail).finally(() => { if (alive) setStartupDone(true); });
    return () => { alive = false; };
  }, [api, setConfig, reconcile, refreshFriends, fail, load, save]);

  // Another device (or the cloud client) changed the file, or the user came
  // back to the window: check for newer data.
  useEffect(() => {
    if (!api) return;
    const off = api.onFileChanged(() => reconcile());
    const onFocus = () => { reconcile(); refreshFriends(); };
    window.addEventListener('focus', onFocus);
    const poll = setInterval(refreshFriends, FRIENDS_REFRESH);
    return () => { off(); window.removeEventListener('focus', onFocus); clearInterval(poll); };
  }, [api, reconcile, refreshFriends]);

  // Flush an unsaved edit when the app quits.
  useEffect(() => {
    if (!api) return;
    const flush = () => {
      if (!timer.current || !configRef.current?.path) return;
      clearTimeout(timer.current);
      const snap = buildSnapshot(deviceId);
      if (api.writeNow(JSON.stringify(snap, null, 1)) != null) writeMeta({ lastSavedAt: snap.savedAt });
    };
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, [api, deviceId]);

  const chooseFile = useCallback(async (mode) => {
    if (!api) return;
    try {
      const cfg = await api.choose(mode, getDisplayName());
      if (!cfg) return; // cancelled
      setConfig({ path: cfg.path, csvCopy: cfg.csvCopy });
      setPendingChoice(null);
      if (mode === 'existing' && cfg.exists) {
        const file = await api.read();
        const snap = file ? parseSnapshot(file.text) : null;
        if (!snap) {
          await api.disable();
          setConfig({ path: null, csvCopy: cfg.csvCopy });
          throw new Error("That file isn't a Card Manager sync file.");
        }
        choosing.current = true;
        setPendingChoice(snap);
        refreshFriends();
        return;
      }
      await save();
      refreshFriends();
    } catch (err) {
      fail(err);
    }
  }, [api, setConfig, save, refreshFriends, fail]);

  const resolveChoice = useCallback(async (useFile) => {
    const snap = pendingChoice;
    setPendingChoice(null);
    choosing.current = false;
    if (!snap) return;
    if (snap.empty) {
      // Empty account: "use the account's data" means start with nothing here.
      if (useFile) { saveBackup(deviceId); clearLocalData({ keepBackup: true }); }
      const ok = await save();
      if (ok && configRef.current?.user) api.markLinked?.(configRef.current.user.id);
      if (useFile) window.location.reload();
      return;
    }
    if (useFile) load(snap);
    else await save();
    if (configRef.current?.user) api.markLinked?.(configRef.current.user.id);
  }, [api, deviceId, pendingChoice, load, save]);

  const disable = useCallback(async () => {
    if (!api) return;
    // Website, signed in and syncing: save to the account first, then clear
    // this browser so the next person to sign in here doesn't get this data.
    // If the save fails, stay signed in rather than lose anything.
    const clearAfter = !!api.cloud && !!configRef.current?.path && !choosing.current;
    if (clearAfter && !(await save())) return;
    clearTimeout(timer.current);
    timer.current = null;
    setPendingChoice(null);
    choosing.current = false;
    if (api.cloud) await signOffPush(); // while still signed in
    setConfig(await api.disable());
    setFriends([]);
    setStatus('idle');
    setError(null);
    if (clearAfter) { clearLocalData(); window.location.reload(); }
  }, [api, setConfig, save]);

  const setCsvCopy = useCallback(async (on) => {
    if (!api) return;
    setConfig(await api.setCsvCopy(on));
    if (on) await save();
  }, [api, setConfig, save]);

  const undoLastLoad = useCallback(async () => {
    if (!restoreBackup()) return;
    setDisplayNameState(getDisplayName());
    setBackupAvailable(false);
    setDataVersion((v) => v + 1);
    setDataReplaced((r) => ({ at: Date.now(), seq: (r?.seq ?? 0) + 1 }));
    dirtyAt.current = Date.now();
    await save(); // the restored data becomes the newest version everywhere
  }, [save]);

  // Restore a backup file (Settings → Backup). The data before it is kept as
  // the undo backup, and the restored data syncs out as the newest version.
  const restoreFile = useCallback(async (snap) => {
    saveBackup(deviceId);
    applySnapshot(snap);
    setDisplayNameState(getDisplayName());
    setBackupAvailable(true);
    setDataVersion((v) => v + 1);
    setDataReplaced((r) => ({ at: Date.now(), seq: (r?.seq ?? 0) + 1 }));
    dirtyAt.current = Date.now();
    await save();
  }, [deviceId, save]);

  const setCsvWriter = useCallback((fn) => { csvWriter.current = fn; }, []);

  const setDisplayName = useCallback((name) => {
    storeDisplayName(name);
    setDisplayNameState(name);
    scheduleSave();
  }, [scheduleSave]);

  const value = useMemo(() => ({
    available: !!api,
    cloud: !!api?.cloud,
    user: config?.user ?? null,
    // Website: signed in AND in the Discord server (only members sync and see the team).
    member: !!config?.member,
    teamEvents: api?.teamEvents ?? null,
    config, status, error, lastSyncAt, dataVersion, backupAvailable, pendingChoice, displayName, friends,
    startupDone, dataReplaced,
    scheduleSave, syncNow: reconcile, chooseFile, resolveChoice, disable, setCsvCopy, undoLastLoad, setCsvWriter,
    setDisplayName, refreshFriends, restoreFile, buildBackup: () => buildSnapshot(deviceId),
  }), [deviceId, restoreFile, api, config, status, error, lastSyncAt, dataVersion, backupAvailable, pendingChoice, displayName, friends,
    startupDone, dataReplaced, scheduleSave, reconcile, chooseFile, resolveChoice, disable, setCsvCopy, undoLastLoad, setCsvWriter,
    setDisplayName, refreshFriends]);

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}
