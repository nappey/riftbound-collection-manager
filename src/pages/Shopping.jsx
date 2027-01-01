import CardImg from '../components/CardImg';
import { useMemo, useState, useCallback } from 'react';
import { useGame } from '../games/GameContext';
import { isPlaysetEligible, cardTarget, ownedTotal, unitPrice, fmt$ } from '../utils/analysis';
import BellIcon from '../components/BellIcon';
import { askNotifyPermission } from '../hooks/usePriceAlerts';
import { usePlace } from '../hooks/usePlace';

export default function Shopping({
  allCards, collection, foilCollection, prices, pricesLoading,
  lookingFor, onToggleLF, onOpenModal,
  alerts = {}, setAlerts, alertHits = [],
}) {
  const game = useGame();
  const { setOrder: SET_ORDER, setLabels: SET_LABELS } = game;
  const [scope, setScope] = usePlace('shopping-scope', 'progress'); // 'progress' | 'all' | 'alerts'
  const [editAlert, setEditAlert] = useState(null); // { id, value } while typing a target price
  const hitIds = useMemo(() => new Set(alertHits.map(h => h.card.id)), [alertHits]);
  const alertCount = Object.keys(alerts).length;

  function saveAlert(card, raw) {
    const v = Number(String(raw).replace(/[^0-9.]/g, ''));
    setEditAlert(null);
    if (!setAlerts) return;
    if (!raw || !Number.isFinite(v) || v <= 0) {
      setAlerts(a => { const n = { ...a }; delete n[card.id]; return n; });
      return;
    }
    askNotifyPermission();
    setAlerts(a => ({ ...a, [card.id]: { target: Math.round(v * 100) / 100 } }));
  }
  const [sort, setSort] = usePlace('shopping-sort', 'set');       // 'set' | 'cost' | 'name'

  // Build the list of needed copies.
  const needed = useMemo(() => {
    const rows = [];
    for (const card of allCards) {
      if (scope === 'alerts') {
        // Every card with an alert, whether or not the playset is done.
        if (!alerts[card.id]) continue;
      } else if (!isPlaysetEligible(card)) continue;
      const owned  = ownedTotal(card, collection, foilCollection);
      const target = cardTarget(card);
      if (scope !== 'alerts' && owned >= target) continue;
      if (scope === 'progress' && owned === 0) continue;
      const price = unitPrice(card, prices);
      const need  = Math.max(scope === 'alerts' ? 1 : 0, target - owned);
      rows.push({ card, owned, target, need, price, lineCost: (price ?? 0) * need });
    }
    return rows;
  }, [allCards, collection, foilCollection, prices, scope, alerts]);

  const totals = useMemo(() => ({
    unique: needed.length,
    copies: needed.reduce((n, r) => n + r.need, 0),
    cost:   needed.reduce((n, r) => n + r.lineCost, 0),
  }), [needed]);

  // Group by set, applying the chosen ordering inside each group.
  const groups = useMemo(() => {
    const bySet = {};
    for (const row of needed) {
      const sid = row.card.set?.set_id ?? 'UNK';
      (bySet[sid] = bySet[sid] || []).push(row);
    }
    const setIds = [
      ...SET_ORDER.filter(s => bySet[s]),
      ...Object.keys(bySet).filter(s => !SET_ORDER.includes(s)),
    ];
    const cmp = sort === 'cost'
      ? (a, b) => b.lineCost - a.lineCost
      : sort === 'name'
      ? (a, b) => a.card.name.localeCompare(b.card.name)
      : (a, b) => (a.card.collector_number ?? 0) - (b.card.collector_number ?? 0);
    return setIds.map(sid => {
      const rows = [...bySet[sid]].sort(cmp);
      return {
        sid,
        label: SET_LABELS[sid] ?? sid,
        rows,
        subtotal: rows.reduce((n, r) => n + r.lineCost, 0),
        copies: rows.reduce((n, r) => n + r.need, 0),
      };
    });
  }, [needed, sort, SET_ORDER, SET_LABELS]);

  const [copied, setCopied] = useState(false);
  const copyBuyList = useCallback(async () => {
    let out = `${game.export.buyListTitle} — ${totals.copies} cards · est. ${fmt$(totals.cost)}\n\n`;
    for (const g of groups) {
      out += `${g.label}\n`;
      for (const r of g.rows) {
        out += `${r.need}x ${r.card.name}${r.price != null ? `  (${fmt$(r.price)} ea)` : ''}\n`;
      }
      out += '\n';
    }
    await navigator.clipboard.writeText(out.trimEnd());
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }, [groups, totals, game]);

  return (
    <div className="shop-wrap">
      <div className="shop-head">
        <div>
          <h1>Shopping List</h1>
          <p>Everything you still need to finish playsets{scope === 'progress' ? ' you’ve started' : ''}.</p>
        </div>
        <div className="shop-summary">
          <div className="shop-stat">
            <span className="shop-stat-label">Cards</span>
            <span className="shop-stat-value">{totals.copies}</span>
          </div>
          <div className="shop-stat">
            <span className="shop-stat-label">Unique</span>
            <span className="shop-stat-value">{totals.unique}</span>
          </div>
          <div className="shop-stat">
            <span className="shop-stat-label">Est. cost</span>
            <span className="shop-stat-value accent">{pricesLoading ? '…' : fmt$(totals.cost)}</span>
          </div>
        </div>
      </div>

      {alertHits.length > 0 && (
        <div className="shop-alert-banner" role="status">
          <BellIcon size={16} />
          <span>
            <b>{alertHits.length} card{alertHits.length === 1 ? ' is' : 's are'} at or under your target price:</b>{' '}
            {alertHits.slice(0, 4).map((h, i) => (
              <span key={h.card.id}>
                {i > 0 && ', '}
                <button className="shop-alert-link" onClick={() => onOpenModal?.(h.card)}>{h.card.name}</button> {fmt$(h.price)}
              </span>
            ))}
            {alertHits.length > 4 && ` and ${alertHits.length - 4} more`}
          </span>
          {scope !== 'alerts' && <button className="btn" onClick={() => setScope('alerts')}>Show alerts</button>}
        </div>
      )}

      <div className="shop-toolbar">
        <div className="seg">
          <button className={scope === 'progress' ? 'active' : ''} onClick={() => setScope('progress')}>In progress</button>
          <button className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>All missing</button>
          {setAlerts && <button className={scope === 'alerts' ? 'active' : ''} onClick={() => setScope('alerts')}>Price alerts{alertCount ? ` · ${alertCount}` : ''}</button>}
        </div>
        <div className="seg">
          <span className="seg-label">Sort</span>
          <button className={sort === 'set' ? 'active' : ''} onClick={() => setSort('set')}>Number</button>
          <button className={sort === 'cost' ? 'active' : ''} onClick={() => setSort('cost')}>Cost</button>
          <button className={sort === 'name' ? 'active' : ''} onClick={() => setSort('name')}>Name</button>
        </div>
        <button className="btn" style={{ marginLeft: 'auto' }} disabled={!needed.length} onClick={copyBuyList}>
          {copied ? '✓ Copied' : 'Copy buy list'}
        </button>
      </div>

      {groups.length === 0 ? (
        <div className="status-placeholder">
          {scope === 'alerts'
            ? 'No price alerts yet. Press the bell on any card in the list to be told when it drops to your price.'
            : scope === 'progress'
            ? 'No partial playsets yet. Start collecting some cards and they’ll show up here.'
            : 'Every playset is complete. Nothing to buy!'}
        </div>
      ) : (
        <div className="shop-groups">
          {groups.map(g => (
            <div key={g.sid} className="shop-group">
              <div className="shop-group-head">
                <span className="shop-group-title">{g.label}</span>
                <span className="shop-group-meta">
                  {g.copies} card{g.copies !== 1 ? 's' : ''}
                  {!pricesLoading && g.subtotal > 0 && <span className="shop-group-cost"> · {fmt$(g.subtotal)}</span>}
                </span>
              </div>
              {g.rows.map(({ card, owned, target, need, price, lineCost }) => (
                <div key={card.id} className={`shop-row${hitIds.has(card.id) ? ' alert-hit' : ''}`}>
                  <span className="shop-need">{need}×</span>
                  <button className="shop-thumb" onClick={() => onOpenModal?.(card)} title="View details">
                    {card.media?.image_url ? <CardImg src={card.media.image_url} alt={card.name} w={120} /> : null}
                  </button>
                  <div className="shop-name-col">
                    <span className="shop-name">{card.name}</span>
                    <span className="shop-owned">have {owned}/{target}</span>
                  </div>
                  <span className="shop-price">{pricesLoading ? '…' : price != null ? `${fmt$(price)} ea` : '—'}</span>
                  <span className="shop-line">{pricesLoading ? '' : lineCost > 0 ? fmt$(lineCost) : '—'}</span>
                  {setAlerts && (editAlert?.id === card.id ? (
                    <input
                      className="shop-alert-input"
                      autoFocus
                      inputMode="decimal"
                      value={editAlert.value}
                      onChange={(e) => setEditAlert({ id: card.id, value: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Enter') saveAlert(card, e.currentTarget.value); if (e.key === 'Escape') setEditAlert(null); }}
                      onBlur={(e) => saveAlert(card, e.currentTarget.value)}
                      placeholder="$ target"
                      aria-label={`Alert me when ${card.name} is at or under this price (empty removes it)`}
                    />
                  ) : (
                    <button
                      className={`tag-btn shop-alert-btn${alerts[card.id] ? ' active' : ''}${hitIds.has(card.id) ? ' hit' : ''}`}
                      onClick={() => setEditAlert({ id: card.id, value: alerts[card.id]?.target ?? (price != null ? (Math.floor(price * 90) / 100).toFixed(2) : '') })}
                      title={alerts[card.id] ? `Alert at ${fmt$(alerts[card.id].target)} or less. Click to change` : 'Set a price alert'}
                      aria-label={alerts[card.id] ? `Price alert at ${fmt$(alerts[card.id].target)}` : `Set a price alert for ${card.name}`}
                    ><BellIcon />{alerts[card.id] ? ` ≤${fmt$(alerts[card.id].target)}` : ''}</button>
                  ))}
                  <button
                    className={`tag-btn lf-tag${lookingFor[card.id] ? ' active lf' : ''}`}
                    onClick={() => onToggleLF?.(card.id)}
                    title="Looking for"
                    aria-label={`Looking for ${card.name}`}
                    aria-pressed={!!lookingFor[card.id]}
                  >LF</button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
