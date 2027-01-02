import { useEffect, useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { useGame } from '../games/GameContext';
import { useSocial } from '../social/SocialContext';
import { useDiscord } from '../discord/DiscordContext';
import CheckForUpdatesButton from '../components/CheckForUpdatesButton';
import CloudSync from '../components/CloudSync';
import TeamLogoSettings from '../components/TeamLogoSettings';
import ExportButton from '../components/ExportButton';
import ImportButton from '../components/ImportButton';
import DisplayOptions from '../components/DisplayOptions';
import { timeAgo } from '../sync/timeAgo';
import { parseSnapshot } from '../sync/snapshot';
import { THEMES, switchTheme, loadThemeId } from '../themes';
import { DECK_LAYOUTS, loadDeckLayout, saveDeckLayout } from '../utils/deckLayout';


const STATUS_LABEL = {
  idle: 'Synced',
  saving: 'Saving…',
  saved: 'Saved',
  loaded: 'Loaded changes from another device',
  error: 'Sync problem',
};

function SyncSection() {
  const sync = useSync();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);

  if (sync.cloud) return <CloudSync />;
  if (!sync.available) {
    return <p className="settings-note">Your data is saved in this browser. To move it to another device, use Back up and Restore above.</p>;
  }

  const { config, status, error, lastSyncAt, backupAvailable, pendingChoice, displayName, friends } = sync;
  const on = !!config?.path;

  return (
    <>
      <p className="settings-note">
        Keep your collection, decks, trade lists and Merchant the same on every computer. Pick a file inside a
        folder that syncs: <b>Google Drive</b> (desktop app), <b>iCloud Drive</b>, <b>Dropbox</b> or <b>OneDrive</b>.
        The app saves to it automatically and picks up changes made on your other devices.
      </p>

      <div className="settings-row">
        <span className="settings-label">Your name</span>
        <input
          className="settings-input"
          value={displayName}
          maxLength={40}
          placeholder="Shown to friends, e.g. Alex"
          onChange={(e) => sync.setDisplayName(e.target.value)}
        />
      </div>

      {pendingChoice && (
        <div className="settings-callout">
          <div>
            This sync file already has data, last saved {timeAgo(pendingChoice.savedAt, now)}.
            Which should this computer use?
          </div>
          <div className="settings-actions">
            <button className="btn primary" onClick={() => sync.resolveChoice(true)}>Use data from file</button>
            <button className="btn danger" onClick={() => sync.resolveChoice(false)}>Replace file with this computer's data</button>
          </div>
        </div>
      )}

      {on ? (
        <>
          <div className="settings-row">
            <span className="settings-label">File</span>
            <code className="settings-path" title={config.path}><bdi>{config.path}</bdi></code>
          </div>
          <div className="settings-row">
            <span className="settings-label">Status</span>
            <span className={`sync-status sync-status--${status}`}>
              <span className="sync-dot" />
              {STATUS_LABEL[status] ?? status}
              {status !== 'error' && status !== 'saving' && <span className="muted"> · {timeAgo(lastSyncAt, now)}</span>}
            </span>
          </div>
          {error && <div className="settings-error">{error}</div>}
          <label className="export-check">
            <input type="checkbox" checked={!!config.csvCopy} onChange={(e) => sync.setCsvCopy(e.target.checked)} />
            Also save a collection CSV next to it (Piltover Archive format)
          </label>
          <div className="settings-actions">
            <button className="btn" onClick={() => sync.syncNow()}>Sync now</button>
            <button className="btn" onClick={() => sync.chooseFile('existing')}>Change file…</button>
            {backupAvailable && (
              <button className="btn" onClick={() => sync.undoLastLoad()}
                title="Put back this computer's data from before the last time changes were loaded from another device">
                Undo last sync load
              </button>
            )}
            <button className="btn ghost danger" onClick={() => sync.disable()}>Turn off sync</button>
          </div>

          <div className="settings-subhead">Friends in this folder</div>
          {friends.length ? (
            <div className="settings-friends">
              {friends.map((f) => (
                <span key={f.id} className="settings-friend" title={f.id}>
                  {f.name} <span className="muted">· {timeAgo(f.savedAt, now)}</span>
                </span>
              ))}
            </div>
          ) : (
            <p className="settings-note small">None yet.</p>
          )}
          <p className="settings-note small">
            To compare collections, share this folder with friends (in Google Drive: right-click the folder → Share,
            then each friend adds it to their <b>My Drive</b> with "Add shortcut"). Each person uses <b>Create sync file…</b> to make
            their <b>own</b> sync file in it. Friends' files are only read here, never changed. Everyone in the
            folder can see your collection, decks and trade lists.
          </p>
        </>
      ) : (
        <>
          {error && <div className="settings-error">{error}</div>}
          <div className="settings-actions">
            <button className="btn primary" onClick={() => sync.chooseFile('new')}>Create sync file…</button>
            <button className="btn" onClick={() => sync.chooseFile('existing')}>Use existing sync file…</button>
          </div>
          <p className="settings-note small">
            First computer: <b>Create</b> a file in your synced folder. Other computers: <b>Use existing</b> and pick that same file.
          </p>
        </>
      )}
    </>
  );
}

// Everything, every game, in one file — and back.
function BackupSection() {
  const sync = useSync();
  const [msg, setMsg] = useState(null);
  const [pending, setPending] = useState(null); // parsed backup awaiting confirmation

  function download() {
    const snap = sync.buildBackup();
    const blob = new Blob([JSON.stringify(snap, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `card-manager-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setMsg({ ok: true, text: 'Backup downloaded.' });
  }
  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const snap = parseSnapshot(await file.text());
    if (!snap) { setMsg({ ok: false, text: `${file.name} isn't a Card Manager backup.` }); return; }
    setPending({ snap, name: file.name });
    setMsg(null);
  }
  async function confirm() {
    const { snap } = pending;
    setPending(null);
    await sync.restoreFile(snap);
    setMsg({ ok: true, text: 'Backup restored.' });
  }
  const games = pending ? Object.keys(pending.snap.games ?? {}) : [];
  return (
    <>
      <p className="settings-note">
        Save everything to one file: your collection, decks and builds, trade lists, Merchant, notes, price alerts
        and goals. Restoring from a file replaces what's on this device.
      </p>
      <div className="settings-actions">
        <button className="btn primary" onClick={download}>Download backup</button>
        <label className="btn">
          Restore from file…
          <input type="file" accept=".json,application/json" onChange={pick} hidden />
        </label>
        {sync.backupAvailable && !pending && (
          <button className="btn ghost" onClick={() => sync.undoLastLoad()} title="Put back the data from before the last restore or sync load">
            Undo last restore
          </button>
        )}
      </div>
      {pending && (
        <div className="settings-callout">
          <div>
            Restore <b>{pending.name}</b>
            {pending.snap.savedAt ? <>, saved {new Date(pending.snap.savedAt).toLocaleString()}</> : null}
            {games.length ? <> ({games.join(', ')})</> : null}? This replaces your current data for those games.
          </div>
          <div className="settings-actions">
            <button className="btn primary" onClick={confirm}>Restore</button>
            <button className="btn ghost" onClick={() => setPending(null)}>Cancel</button>
          </div>
        </div>
      )}
      {msg && <p className={`settings-note small${msg.ok ? '' : ' warn'}`} role="status">{msg.text}</p>}
    </>
  );
}

function DiscordSection() {
  const discord = useDiscord();
  const [key, setKey] = useState('');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);

  const { link, busy, notice } = discord;

  if (!link) {
    const submit = async (e) => {
      e.preventDefault();
      if (await discord.linkWithKey(key)) setKey('');
    };
    return (
      <>
        <p className="settings-note">
          Shares your Riftbound collection counts and trade lists with the team Discord bot so people can find trades.
        </p>
        <form className="settings-row" onSubmit={submit}>
          <span className="settings-label">Link key</span>
          <input
            className="settings-input"
            value={key}
            placeholder="Paste the link from /collection link"
            onChange={(e) => setKey(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
          <button className="btn primary" type="submit" disabled={!key.trim() || busy === 'linking'}>
            {busy === 'linking' ? 'Linking…' : 'Link'}
          </button>
        </form>
        {notice && <div className="settings-error">{notice}</div>}
        <p className="settings-note small">
          In Discord, run <b>/collection link</b> — the bot replies privately with a link key that works once, for 10 minutes.
          Each device links separately.
        </p>
      </>
    );
  }

  return (
    <>
      <div className="settings-row">
        <span className="settings-label">Status</span>
        <span className={`sync-status sync-status--${link.lastError ? 'error' : 'idle'}`}>
          <span className="sync-dot" />
          Linked as @{link.user?.name ?? 'unknown'}
          <span className="muted">
            {' · '}
            {busy === 'sending' ? 'sending…'
              : link.lastError ? link.lastError
              : link.lastPushedAt ? `last sent ${timeAgo(link.lastPushedAt, now)}`
              : discord.cardsReady ? 'not sent yet' : 'waiting for Riftbound cards to load'}
          </span>
        </span>
      </div>
      <div className="settings-actions">
        <button className="btn" onClick={() => discord.sendNow()} disabled={!!busy || !discord.cardsReady}>Send now</button>
        <button className="btn ghost danger" onClick={() => discord.unlink()} disabled={busy === 'unlinking'}>Unlink</button>
      </div>
      <p className="settings-note small">
        Your Riftbound collection counts, Looking For and Up For Trade lists are sent to the bot whenever they change.
        Decks and the Traveling Merchant aren't shared.
      </p>
    </>
  );
}

function AppearanceSection() {
  const [current, setCurrent] = useState(loadThemeId);
  const pick = (id, e) => {
    if (id === current) return;
    switchTheme(id, e && e.clientX ? { x: e.clientX, y: e.clientY } : null);
    setCurrent(id);
  };
  return (
    <div className="theme-grid">
      {THEMES.map((t) => (
        <button
          key={t.id}
          data-theme={t.id}
          className={`theme-card${current === t.id ? ' theme-card--active' : ''}`}
          onClick={(e) => pick(t.id, e)}
          aria-pressed={current === t.id}
        >
          <span className="theme-card-art">
            {t.art ? <img src={t.art} alt="" loading="lazy" />
              : <span className="theme-card-swatch" />}
          </span>
          <span className="theme-card-strip" />
          <span className="theme-card-text">
            <span className="theme-card-name">{t.name}{current === t.id && <span className="theme-card-check">✓</span>}</span>
            <span className="theme-card-blurb">{t.blurb}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function CardLibrarySection({ cardCount, onReload }) {
  const game = useGame();
  const [busy, setBusy] = useState(null); // 'reload' | 'clear' while running
  const [progress, setProgress] = useState(null);
  const [status, setStatus] = useState(null);

  const run = async (kind) => {
    setBusy(kind);
    setStatus(null);
    setProgress(null);
    try {
      const n = await onReload({ clearCache: kind === 'clear', onProgress: (done, total) => setProgress({ done, total }) });
      setStatus(`${kind === 'clear' ? 'Cache cleared — loaded' : 'Loaded'} ${n} cards.`);
    } catch (e) {
      setStatus(`Couldn't load cards: ${e?.message ?? e}. ${kind === 'clear' ? 'The cache was cleared; the current cards stay until the next launch.' : 'Kept the current cards.'}`);
    } finally {
      setBusy(null);
    }
  };
  const working = progress ? `Loading… ${progress.done}/${progress.total}` : 'Loading…';

  return (
    <>
      <p className="settings-note">
        {game.label} cards are saved on this device so the app opens fast, and refreshed in the background on launch.
        Reload to pull the latest cards and prices now; clear the cache if cards look wrong or out of date.
        Your collection isn't affected.
      </p>
      <div className="settings-row">
        <span className="settings-label">Cards loaded</span>
        <span>{cardCount}</span>
      </div>
      <div className="settings-actions">
        <button className="btn" onClick={() => run('reload')} disabled={!!busy}>
          {busy === 'reload' ? working : 'Reload card library'}
        </button>
        <button className="btn ghost danger" onClick={() => run('clear')} disabled={!!busy}
          title="Delete the saved card lists and reload it">
          {busy === 'clear' ? working : 'Clear cache & reload'}
        </button>
      </div>
      {status && <p className="settings-note small">{status}</p>}
    </>
  );
}

// Deck builder layout (Classic / Workspace), per device. The builder's
// header has the same switch.
function DeckLayoutSection() {
  const [layout, setLayout] = useState(loadDeckLayout);
  return (
    <fieldset className="deck-layout-options">
      <legend className="settings-note">Choose how the deck builder is laid out. You can also switch from the builder's header.</legend>
      {DECK_LAYOUTS.map((l) => (
        <label key={l.id} className={`deck-layout-option${layout === l.id ? ' active' : ''}`}>
          <input
            type="radio"
            name="deck-layout"
            value={l.id}
            checked={layout === l.id}
            onChange={() => { setLayout(l.id); saveDeckLayout(l.id); }}
          />
          <span className={`deck-layout-preview ${l.id}`} aria-hidden="true">
            {l.id === 'classic'
              ? <><i className="g" /><i className="g" /><i className="g" /><i className="g" /><i className="p" /></>
              : <><i className="f" /><i className="g" /><i className="g" /><i className="l" /></>}
          </span>
          <span className="deck-layout-text"><b>{l.name}</b><span>{l.blurb}</span></span>
        </label>
      ))}
    </fieldset>
  );
}

export default function Settings({ allCards, collection, foilCollection, onImport, onReloadCards }) {
  const social = useSocial();
  const [version, setVersion] = useState(null);
  useEffect(() => {
    window.__electron__?.appVersion?.().then(setVersion).catch(() => {});
  }, []);

  return (
    <div className="settings-page">
      <h1>Settings</h1>

      <section className="settings-card">
        <h2>Backup &amp; restore</h2>
        <BackupSection />
        <h3>Collection CSV</h3>
        <p className="settings-note">
          Import or export your collection as a CSV (Piltover Archive format). Importing sets the counts for every card in the file.
        </p>
        <div className="settings-actions">
          <ExportButton allCards={allCards} collection={collection} foilCollection={foilCollection} />
          <ImportButton allCards={allCards} onImport={onImport} />
        </div>
      </section>

      <section className="settings-card">
        <h2>Sync between devices</h2>
        <SyncSection />
      </section>

      {social?.enabled && <section className="settings-card">
        <h2>Team logo</h2>
        <TeamLogoSettings />
      </section>}

      <section className="settings-card">
        <h2>Theme</h2>
        <AppearanceSection />
      </section>

      <section className="settings-card">
        <h2>Text, contrast and motion</h2>
        <DisplayOptions />
      </section>

      <section className="settings-card">
        <h2>Deck builder</h2>
        <DeckLayoutSection />
      </section>

      <section className="settings-card">
        <h2>Discord</h2>
        <DiscordSection />
      </section>

      <section className="settings-card">
        <h2>Card library</h2>
        <CardLibrarySection cardCount={allCards.length} onReload={onReloadCards} />
      </section>

      {/* The website updates itself on reload; only the desktop app has releases. */}
      {window.__electron__ && <section className="settings-card">
        <h2>Updates</h2>
        <div className="settings-row">
          <span className="settings-label">Version</span>
          <span>{version ? `v${version}` : window.__electron__ ? '…' : 'Browser build'}</span>
        </div>
        <div className="settings-actions">
          <CheckForUpdatesButton />
        </div>
      </section>}

      <p className="settings-legal">
        Theme art is from Riftbound cards and League of Legends splash art by Riot Games, used under Riot's Legal Jibber Jabber policy.
        Card Manager isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or
        anyone officially involved in producing or managing Riot Games properties. Riot Games and all
        associated properties are trademarks or registered trademarks of Riot Games, Inc.
      </p>
    </div>
  );
}
