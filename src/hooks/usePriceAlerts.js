import { useEffect, useMemo } from 'react';
import { useStoredState } from './useStoredState';
import { storageKeys } from '../games/storage';
import { unitPrice, fmt$ } from '../utils/analysis';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Price alerts: { [cardId]: { target, notified? } }. Returns the alerts, a
 * setter, and the cards now at or under their target. Each hit raises a
 * desktop notification at most once a day per card (when allowed).
 */
export function usePriceAlerts(gameId, allCards, prices, pricesLoading) {
  const [alerts, setAlerts] = useStoredState(storageKeys(gameId).alerts, {});
  const hits = useMemo(() => {
    if (pricesLoading) return [];
    const byId = new Map(allCards.map(c => [c.id, c]));
    const out = [];
    for (const [id, a] of Object.entries(alerts)) {
      const card = byId.get(id);
      const price = card ? unitPrice(card, prices) : null;
      if (card && price != null && a?.target != null && price <= a.target) out.push({ card, price, target: a.target });
    }
    return out;
  }, [alerts, allCards, prices, pricesLoading]);

  useEffect(() => {
    if (!hits.length || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const day = today();
    const fresh = hits.filter(h => alerts[h.card.id]?.notified !== day);
    if (!fresh.length) return;
    const body = fresh.length === 1
      ? `${fresh[0].card.name} is ${fmt$(fresh[0].price)} (your target ${fmt$(fresh[0].target)}).`
      : `${fresh.slice(0, 3).map(h => `${h.card.name} ${fmt$(h.price)}`).join(', ')}${fresh.length > 3 ? ` and ${fresh.length - 3} more` : ''}.`;
    try { new Notification(fresh.length === 1 ? 'Price alert' : `${fresh.length} price alerts`, { body }); } catch { /* not supported here */ }
    setAlerts(prev => {
      const next = { ...prev };
      for (const h of fresh) if (next[h.card.id]) next[h.card.id] = { ...next[h.card.id], notified: day };
      return next;
    });
  }, [hits, alerts, setAlerts]);

  return { alerts, setAlerts, hits };
}

/** Ask for notification permission the first time someone sets an alert. */
export function askNotifyPermission() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
}
