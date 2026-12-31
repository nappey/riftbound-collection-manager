import { useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { signInWithDiscord } from '../sync/cloud';
import { timeAgo } from '../sync/timeAgo';
import logoUrl from '../assets/logo.png';
import './social.css';

// Website only: nothing past this page until you've signed in with Discord and
// the site has confirmed you're in the server. The desktop app has no gate.
//
//   checking   → a quiet loading screen (no flash of the app)
//   signed out → Sign in with Discord
//   not in the server / check expired / couldn't check → why, and sign in again
//   first sign-in with data on both sides → which data to keep
//   member     → the app
export default function AuthGate({ children }) {
  const sync = useSync();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [now] = useState(() => Date.now());

  if (!sync?.cloud) return children;
  if (!sync.startupDone && !sync.pendingChoice) {
    return (
      <AuthShell>
        <p className="auth-checking" role="status"><span className="auth-spinner" aria-hidden="true" /> Checking your sign-in…</p>
      </AuthShell>
    );
  }
  if (sync.member && !sync.pendingChoice) return children;

  const signIn = async () => {
    setBusy(true);
    setError(null);
    try { await signInWithDiscord(); } catch (e) { setError(e?.message ?? String(e)); setBusy(false); }
  };
  const name = sync.user?.name || 'your Discord account';
  const cfg = sync.config ?? {};

  if (sync.member && sync.pendingChoice?.empty) {
    return (
      <AuthShell>
        <h1>Welcome</h1>
        <p>
          Your account is new, but this browser already has a collection saved in it. If it's yours, add it to your
          account. If someone else used this browser, start empty.
        </p>
        <div className="auth-actions auth-actions--stack">
          <button className="btn primary" onClick={() => sync.resolveChoice(false)}>Add it to my account</button>
          <button className="btn" onClick={() => sync.resolveChoice(true)}>Start empty</button>
        </div>
        <p className="auth-note">Starting empty keeps a copy you can put back with Undo in Settings.</p>
      </AuthShell>
    );
  }

  if (sync.member && sync.pendingChoice) {
    return (
      <AuthShell>
        <h1>Welcome back</h1>
        <p>
          Your account already has data, last saved {timeAgo(sync.pendingChoice.savedAt, now)}, and this browser
          has its own. Which should be kept?
        </p>
        <div className="auth-actions auth-actions--stack">
          <button className="btn primary" onClick={() => sync.resolveChoice(true)}>Use my account's data</button>
          <button className="btn" onClick={() => sync.resolveChoice(false)}>Replace it with this browser's data</button>
        </div>
        <p className="auth-note">Either way, the data that gets replaced can be put back with Undo in Settings.</p>
      </AuthShell>
    );
  }

  if (sync.user) {
    return (
      <AuthShell>
        <h1>{cfg.memberExpired ? 'Time to sign in again' : cfg.memberError ? 'Couldn\'t check your membership' : 'Not in the server'}</h1>
        {cfg.memberExpired ? (
          <p>Signed in as <b>{name}</b>. The site rechecks server membership every 30 days.</p>
        ) : cfg.memberError ? (
          <p>Discord or the database didn't answer: {cfg.memberError}. Try signing in again in a moment.</p>
        ) : (
          <p>
            You're signed in as <b>{name}</b>, but that account isn't in the Discord server this site is for. Join the
            server, or sign in with the account that's in it.
          </p>
        )}
        {error && <div className="settings-error">{error}</div>}
        <div className="auth-actions">
          <button className="btn primary auth-discord" disabled={busy} onClick={signIn}>
            <DiscordIcon /> {busy ? 'Opening Discord…' : 'Sign in again'}
          </button>
          <button className="btn ghost" onClick={() => sync.disable()}>Use a different account</button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <h1>Sign in</h1>
      <p>Track your Riftbound collection, build decks, and see what the rest of the team owns and shares.</p>
      {(error || sync.error) && <div className="settings-error">{error || sync.error}</div>}
      <div className="auth-actions">
        <button className="btn primary auth-discord" disabled={busy} onClick={signIn}>
          <DiscordIcon /> {busy ? 'Opening Discord…' : 'Sign in with Discord'}
        </button>
      </div>
      <p className="auth-note">
        For members of our Discord server. The site uses your Discord name and picture and checks that you're in the
        server; it can't read your messages or post anything.
      </p>
    </AuthShell>
  );
}

function AuthShell({ children }) {
  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <img src={logoUrl} alt="" width="40" height="40" />
          <span><b>Card Manager</b> <span className="muted">/ Riftbound</span></span>
        </div>
        {children}
      </div>
    </main>
  );
}

function DiscordIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.3 4.4A19.6 19.6 0 0 0 15.4 3l-.6 1.3a18.2 18.2 0 0 0-5.6 0L8.6 3a19.5 19.5 0 0 0-4.9 1.5C.6 9.1-.3 13.6.1 18a19.8 19.8 0 0 0 6 3l1.3-2a12.8 12.8 0 0 1-2-1l.5-.4a14 14 0 0 0 12.2 0l.5.4c-.6.4-1.3.7-2 1l1.3 2a19.7 19.7 0 0 0 6-3c.5-5.1-.8-9.6-3.6-13.6ZM8 15.3c-1.2 0-2.2-1.1-2.2-2.4S6.8 10.5 8 10.5s2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Zm8 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Z" />
    </svg>
  );
}
