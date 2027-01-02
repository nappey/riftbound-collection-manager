import { useState } from 'react';
import { useSocial } from '../social/SocialContext';
import { useSync } from '../sync/SyncContext';
import { readLogo } from '../utils/teamLogo';

// Settings → Team logo: one picture for everybody. Any member can change it.
export default function TeamLogoSettings() {
  const { logo, saveLogo, members, userId } = useSocial();
  const canSave = !!useSync()?.member;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  async function save(make, done) {
    setBusy(true);
    setMsg(null);
    try {
      await saveLogo(await make());
      setMsg({ ok: true, text: done });
    } catch (e) {
      setMsg({ ok: false, text: e?.notSetUp ? "The team database isn't set up for logos yet. Run supabase/schema.sql in Supabase, then try again." : e?.message ?? String(e) });
    }
    setBusy(false);
  }
  function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) save(() => readLogo(file), 'Saved. Teammates see it the next time they open the site.');
  }
  const by = logo?.by && (logo.by === userId ? 'you' : members.find((m) => m.id === logo.by)?.name);
  return (
    <>
      <p className="settings-note">Shown at the top of the sidebar and on the home page, for everyone on the team. Any member can change it.</p>
      <div className="settings-logo">
        {logo?.image ? <img src={logo.image} alt="Team logo" /> : <span>No logo</span>}
        <div>
          <div className="settings-actions">
            <label className={`btn primary${busy ? ' busy' : ''}`}>
              {busy ? 'Saving…' : logo?.image ? 'Change logo' : 'Add a logo'}
              <input type="file" accept="image/*" disabled={busy || !canSave} onChange={pick} />
            </label>
            {logo?.image && (
              <button className="btn ghost danger" disabled={busy} onClick={() => { if (window.confirm('Remove the team logo for everyone?')) save(() => null, 'Removed.'); }}>Remove</button>
            )}
          </div>
          <p className="settings-note small">{logo?.image && by ? `Added by ${by}. ` : ''}A square PNG with a see-through background looks best.</p>
        </div>
      </div>
      {msg && <p className={`settings-note small${msg.ok ? '' : ' warn'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </>
  );
}
