import { useEffect, useState } from 'react';
import { validHistory } from '../utils/priceHistory';
import { IS_SITE, SITE_HISTORY_URL } from '../web/siteData';

// Dev and tests can point at another copy of the file.
const OVERRIDE = import.meta.env.VITE_PRICE_HISTORY_URL;
// Until the site has published one, development uses the weekly prices in the repo.
const DEV_SEED = '/scripts/web-data/price-history-seed.json';
const loaded = new Map(); // url → promise of the history (or null)

function load(url) {
  if (!loaded.has(url)) {
    loaded.set(url, fetch(url)
      .then(r => (r.ok ? r : import.meta.env.DEV ? fetch(DEV_SEED) : null))
      .then(r => (r?.ok ? r.json() : null))
      .then(h => (validHistory(h) ? h : null))
      .catch(() => { loaded.delete(url); return null; })); // offline — try again next time
  }
  return loaded.get(url);
}

/** The game's price history file, or null while loading / if there isn't one. */
export function usePriceHistory(game) {
  // The website reads the copy published next to it.
  const url = game.prices?.historyUrl ? OVERRIDE ?? (IS_SITE ? SITE_HISTORY_URL : game.prices.historyUrl) : null;
  const [state, setState] = useState({ url: null, history: null });
  useEffect(() => {
    if (!url) return undefined;
    let live = true;
    load(url).then(history => { if (live) setState({ url, history }); });
    return () => { live = false; };
  }, [url]);
  return state.url === url ? state.history : null;
}
