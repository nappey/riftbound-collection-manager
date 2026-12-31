import { useEffect, useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { timeAgo } from '../sync/timeAgo';
import { signInWithDiscord } from '../sync/cloud';

// Settings → Sync on the website: Discord sign-in and sync status.
// (The desktop app's folder-based version is SyncSection in Settings.jsx.)

const STATUS_LABEL = {
  idle: 'Synced',
  saving: 'Saving…',
  saved: 'Saved',
  loaded: 'Loaded changes from another device',
  error: 'Sync problem',
};

export default function CloudSync() {
  const sync = useSync();
  const { status, error, lastSyncAt, backupAvailable, pendingChoice, displayName, user } = sync;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);
  const [busy, setBusy] = useState(false);
  const [signInError, setSignInError] = useState(null);

  if (!user) {
    return (
      <>
        <p className="settings-note">
          Sign in to keep your collection, decks, trade lists and Merchant the same on every device, and to
          see the team's collections, shared decks and trades. Only members of the Discord server get in. Until
          then, everything is saved in this browser only.
        </p>
        {signInError && <div className="settings-error">{signInError}</div>}
        <div className="settings-actions">
          <button className="btn primary" disabled={busy} onClick={async () => {
            setBusy(true);
            setSignInError(null);
            try { await sync.chooseFile('new'); } catch (e) { setSignInError(e?.message ?? String(e)); setBusy(false); }
          }}>
            {busy ? 'Opening Discord…' : 'Sign in with Discord'}
          </button>
        </div>
        <p className="settings-note small">
          The site uses your Discord name and picture, and checks once at sign-in that you're in the server. The team can
          see your collection, trade lists and any decks you choose to share, but can never change them. Everything else
          stays private.
        </p>
      </>
    );
  }

  if (!sync.member) {
    return (
      <>
        <div className="settings-row">
          <span className="settings-label">Signed in</span>
          <span className="cloud-user">
            {user.avatar && <img className="cloud-avatar" src={user.avatar} alt="" referrerPolicy="no-referrer" />}
            {user.name || 'Discord account'}
          </span>
        </div>
        <div className="settings-callout">
          {sync.config?.memberExpired
            ? <div>The site rechecks server membership every 30 days. Sign in with Discord again to keep syncing.</div>
            : sync.config?.memberError
            ? <div>Couldn't check your server membership: {sync.config.memberError}</div>
            : <div>This Discord account isn't in the server, so nothing syncs and the team's data stays hidden. Your data is still saved in this browser. Join the server, then sign in again.</div>}
        </div>
        {signInError && <div className="settings-error">{signInError}</div>}
        <div className="settings-actions">
          <button className="btn primary" disabled={busy} onClick={async () => {
            setBusy(true);
            setSignInError(null);
            try { await signInWithDiscord(); } catch (e) { setSignInError(e?.message ?? String(e)); setBusy(false); }
          }}>{busy ? 'Opening Discord…' : 'Sign in again'}</button>
          <button className="btn ghost danger" onClick={() => sync.disable()}>Sign out</button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="settings-row">
        <span className="settings-label">Signed in</span>
        <span className="cloud-user">
          {user.avatar && <img className="cloud-avatar" src={user.avatar} alt="" referrerPolicy="no-referrer" />}
          {user.name || 'Discord account'}
        </span>
      </div>

      <div className="settings-row">
        <span className="settings-label">Your name</span>
        <input
          className="settings-input"
          value={displayName}
          maxLength={40}
          placeholder={user.name || 'Shown to the team, e.g. Alex'}
          onChange={(e) => sync.setDisplayName(e.target.value)}
        />
      </div>

      {pendingChoice && !pendingChoice.empty && (
        <div className="settings-callout">
          <div>
            Your account already has data, last saved {timeAgo(pendingChoice.savedAt, now)}, and this browser
            has its own. Which should be kept? Nothing syncs until you choose.
          </div>
          <div className="settings-actions">
            <button className="btn primary" onClick={() => sync.resolveChoice(true)}>Use my account's data</button>
            <button className="btn danger" onClick={() => sync.resolveChoice(false)}>Replace it with this browser's data</button>
          </div>
          <p className="settings-note small">Either way, the data that gets replaced can be put back with Undo.</p>
        </div>
      )}

      {!pendingChoice && (
        <div className="settings-row">
          <span className="settings-label">Status</span>
          <span className={`sync-status sync-status--${status}`}>
            <span className="sync-dot" />
            {STATUS_LABEL[status] ?? status}
            {status !== 'error' && status !== 'saving' && lastSyncAt && <span className="muted"> · {timeAgo(lastSyncAt, now)}</span>}
          </span>
        </div>
      )}
      {error && <div className="settings-error">{error}</div>}
      <div className="settings-actions">
        {!pendingChoice && <button className="btn" onClick={() => sync.syncNow()}>Sync now</button>}
        {backupAvailable && (
          <button className="btn" onClick={() => sync.undoLastLoad()}
            title="Put back this browser's data from before the last time changes were loaded">
            Undo last sync load
          </button>
        )}
        <button className="btn ghost danger" onClick={() => sync.disable()}
          title="Saves to your account, then removes your data from this browser. Sign in again to get it back.">
          Sign out
        </button>
      </div>

      <p className="settings-note small">
        The team sees your collection, trade lists and the decks you share, never changes them. Everything else stays
        private. More on the <b>Team</b> tab.
      </p>
    </>
  );
}
