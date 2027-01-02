import { useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { signInWithDiscord } from '../sync/cloud';
import './social.css';

// Shown on the Team pages until the visitor is signed in AND in the Discord
// server. Returns null when they're a member, so pages render normally.
export default function TeamGate({ title = 'Team' }) {
  const sync = useSync();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (sync?.member) return null;

  const signIn = async () => {
    setBusy(true);
    setError(null);
    try { await signInWithDiscord(); } catch (e) { setError(e?.message ?? String(e)); setBusy(false); }
  };

  return (
    <div className="fr-page">
      <div className="fr-hero">
        <h1>{title}</h1>
        {!sync?.user ? (
          <>
            <p>Sign in with Discord to see the team's collections and shared decks.</p>
            <ul className="fr-hero-points">
              <li>See who on the team owns the cards your deck still needs</li>
              <li>Share decks and copy each other's lists</li>
              <li>Find swaps and see what everyone is looking for</li>
            </ul>
          </>
        ) : sync.config?.memberExpired ? (
          <p>
            Signed in as <b>{sync.user.name || 'your Discord account'}</b>. The site rechecks server membership every
            30 days. Sign in with Discord again to keep going.
          </p>
        ) : sync.config?.memberError ? (
          <p>Couldn't check your server membership: {sync.config.memberError}</p>
        ) : (
          <p>
            You're signed in as <b>{sync.user.name || 'your Discord account'}</b>, but that account isn't in the
            server, so the team's data stays hidden and nothing syncs. Join the server, then sign in again.
          </p>
        )}
        {error && <div className="settings-error">{error}</div>}
        <div className="settings-actions">
          <button className="btn primary" disabled={busy} onClick={signIn}>
            {busy ? 'Opening Discord…' : sync?.user ? 'Sign in again' : 'Sign in with Discord'}
          </button>
          {sync?.user && <button className="btn ghost" onClick={() => sync.disable()}>Sign out</button>}
        </div>
        <p className="settings-note small">
          Only server members get in. The team can see your collection, trade lists, event results, events you add and the decks you share, but never
          change them.
        </p>
      </div>
    </div>
  );
}
