import { useState } from 'react';
import './avatar.css';

const initials = (name) => (name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

// Someone's Discord picture, or their initials if they have none (or it fails to load).
export default function Avatar({ name, src = null, size = 32 }) {
  const [failed, setFailed] = useState(null); // the address that didn't load
  if (src && failed !== src) {
    return (
      <img className="avatar" src={src} alt="" width={size} height={size} loading="lazy"
        referrerPolicy="no-referrer" onError={() => setFailed(src)} />
    );
  }
  // A stable hue per name, so each person keeps their colour everywhere.
  let h = 0;
  for (const ch of name || '') h = (h * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span className="avatar" style={{ '--h': h, width: size, height: size, fontSize: size * 0.38 }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
