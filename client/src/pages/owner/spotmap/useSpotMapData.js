import { useState, useEffect, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';
import { idbAll } from '../../../services/offlineDb.js';

/** Overlay queued offline orders onto the tile state so a spot punched offline shows
 *  as "Making" with its items + total (it isn't in the cached active-by-table until it
 *  syncs). Item names are resolved from the cached menu. */
async function withOfflineOrders(baseTables, menuItems) {
  let ops = [];
  try { ops = await idbAll('outbox'); } catch { /* ignore */ }
  if (!ops.length) return baseTables;
  const nameById = {};
  for (const mi of (menuItems || [])) nameById[String(mi._id || mi.id)] = mi.name;
  const byTable = {};
  const settled = new Set();      // tableIds with a queued bill_done → spot is done (Free)
  const transfers = {};           // source tableId → target tableId
  for (const op of ops) {
    if (op.opType === 'create_order') {
      const tid = op.payload?.tableId;
      if (!tid) continue;
      const items = (op.payload.items || []).map((it) => ({
        name: it.name || nameById[String(it.menuItemId)] || 'Item',
        quantity: Number(it.quantity) || 1,
        price: Number(it.price) || 0,
      }));
      const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
      const cur = byTable[tid] || { total: 0, items: [], startedAt: op.clientTs, clientOpIds: [] };
      cur.total += subtotal;
      cur.items.push(...items);
      cur.clientOpIds.push(op.clientOpId);
      if (new Date(op.clientTs) < new Date(cur.startedAt)) cur.startedAt = op.clientTs;
      byTable[tid] = cur;
    } else if (op.opType === 'bill_done' && op.tableId) {
      settled.add(String(op.tableId));
    } else if (op.opType === 'transfer_session' && op.tableId && op.targetTableId) {
      transfers[String(op.tableId)] = String(op.targetTableId);
    }
  }
  // Move a punched-offline spot to its transfer target.
  for (const [src, tgt] of Object.entries(transfers)) {
    if (!byTable[src]) continue;
    const s = byTable[src];
    const t = byTable[tgt] || { total: 0, items: [], startedAt: s.startedAt, clientOpIds: [] };
    t.total += s.total; t.items.push(...s.items); t.clientOpIds.push(...s.clientOpIds);
    byTable[tgt] = t;
    delete byTable[src];
  }
  return baseTables.map((t) => {
    // Settled offline (a real synced spot OR an offline-created one) → show Free
    // optimistically; the queued bill_done closes the session on sync.
    if (settled.has(String(t.tableId))) {
      return { ...t, status: 'free', runningTotal: 0, total: 0, items: [], offlineSettled: true };
    }
    const off = byTable[String(t.tableId)];
    if (!off) return t;
    const isFree = !t.status || t.status === 'free';
    return {
      ...t,
      status: isFree ? 'received' : t.status,
      total: (Number(t.total) || 0) + off.total,
      runningTotal: (Number(t.runningTotal) || 0) + off.total,
      items: [...(Array.isArray(t.items) ? t.items : []), ...off.items],
      sessionStartedAt: t.sessionStartedAt || off.startedAt,
      offlinePending: true,
      offlineClientOpIds: off.clientOpIds,
    };
  });
}

const COLORS = {
  free:        { key: 'free',     label: 'Free',       dot: '#22c55e', border: '#22c55e', tint: '#ffffff', text: '#16a34a' },
  received:    { key: 'making',   label: 'Making',     dot: '#f59e0b', border: '#f59e0b', tint: '#fffbeb', text: '#b45309' },
  preparing:   { key: 'making',   label: 'Making',     dot: '#f59e0b', border: '#f59e0b', tint: '#fffbeb', text: '#b45309' },
  ready:       { key: 'ready',    label: 'Ready',      dot: '#3b82f6', border: '#3b82f6', tint: '#eff6ff', text: '#1d4ed8' },
  pending_bill:{ key: 'bill',     label: 'Bill asked', dot: '#6b7280', border: '#6b7280', tint: '#ffffff', text: '#374151' },
  takeaway:    { key: 'takeaway', label: 'Takeaway',   dot: '#fb923c', border: '#fb923c', tint: '#fff7ed', text: '#c2410c' },
};

export function statusColor(status) {
  return COLORS[status] || COLORS.free;
}

/** "Just now" / "12m" / "1h 5m" for a timer since `startedAtMs`. */
export function elapsedLabel(startedAtMs, nowMs) {
  const min = Math.floor((nowMs - startedAtMs) / 60000);
  if (!Number.isFinite(min) || min < 1) return 'Just now';
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

/** Allowed minutes before a tile is "overdue": prep + buffer when known, else the flat limit. */
export function allowedMinutes(prepMinutes, limitMin, bufferMin) {
  const prep = Number(prepMinutes) || 0;
  return prep > 0 ? prep + (Number(bufferMin) || 0) : (Number(limitMin) || 30);
}

/** True when elapsed since `startedAtMs` has passed the allowed budget. */
export function isOverdue(startedAtMs, nowMs, prepMinutes, limitMin, bufferMin) {
  if (!startedAtMs) return false;
  const elapsedMin = (nowMs - startedAtMs) / 60000;
  return elapsedMin >= allowedMinutes(prepMinutes, limitMin, bufferMin);
}

/**
 * Flatten a session's orders[] (from GET /tables/:id/bill) into display line items
 * for RunningOrderSheet, MERGING identical non-voided items across order rounds so a
 * repeated item shows as one line with a summed quantity (e.g. "2 × Momo") instead of
 * two separate "1 ×" lines. The merge key is menuItemId + variant + modifiers + price.
 *
 * Each returned line keeps `refs: [{ orderId, itemId }]` for every underlying order-item,
 * so voiding the line cancels all of them. Voided items and items without a menuItemId
 * are never merged — each keeps its own row (voided ones render struck-through).
 */
export function flattenBillOrders(orders) {
  const modSig = (mods) =>
    (Array.isArray(mods) ? mods : [])
      .map((m) => `${m.modifierGroupId}:${m.optionId}`)
      .sort()
      .join(',');

  const byKey = new Map();
  const result = [];

  for (const o of orders ?? []) {
    for (const item of o.items ?? []) {
      const voided = item.billAdjustment?.voided === true;
      const menuItemId = item.menuItemId ? String(item.menuItemId) : undefined;
      const line = {
        name: item.name,
        quantity: item.quantity,
        price: item.price,
        lineTotal: item.quantity * item.price,
        orderId: o._id,
        itemId: item._id,
        voided,
        menuItemId,
        variantKey: item.variantKey,
        variantLabel: item.variantLabel,
        selectedModifiers: Array.isArray(item.selectedModifiers) ? item.selectedModifiers : undefined,
        instructions: item.instructions || undefined,
        refs: [{ orderId: o._id, itemId: item._id }],
      };

      // Voided lines and lines we can't safely re-add/merge stay as their own row.
      if (voided || !menuItemId) {
        result.push(line);
        continue;
      }

      // Include the note in the key so two same-item lines with different notes stay separate.
      const key = `${menuItemId}|${line.variantKey ?? ''}|${modSig(line.selectedModifiers)}|${line.instructions ?? ''}|${line.price}`;
      const existing = byKey.get(key);
      if (existing) {
        existing.quantity += line.quantity;
        existing.lineTotal += line.lineTotal;
        existing.refs.push({ orderId: o._id, itemId: item._id });
      } else {
        byKey.set(key, line);
        result.push(line);
      }
    }
  }

  return result;
}

export function useSpotMapData(restaurantId) {
  const [tables, setTables] = useState([]);
  const [menu, setMenu] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(() => {
    if (!restaurantId) return;
    Promise.allSettled([
      axios.get(`/restaurants/${restaurantId}/orders/active-by-table`),
      axios.get(`/restaurants/${restaurantId}/menu/order-items`),
      axios.get(`/restaurants/me/frequent-items`),
      axios.get(`/restaurants/${restaurantId}/offers?activeOnly=true`),
    ]).then(async ([t, m, f, o]) => {
      const menuItems = m.status === 'fulfilled'
        ? (Array.isArray(m.value.data) ? m.value.data : m.value.data.items || [])
        : [];
      const baseTables = t.status === 'fulfilled' ? (t.value.data.tables || t.value.data || []) : [];
      setTables(await withOfflineOrders(baseTables, menuItems));
      setMenu(menuItems);
      const fav = f.status === 'fulfilled' && Array.isArray(f.value.data) ? f.value.data : [];
      setFavorites(fav.length ? fav : menuItems);
      // GET /offers returns { offers: [...] } (not a bare array)
      const offerList = o.status === 'fulfilled'
        ? (Array.isArray(o.value.data?.offers) ? o.value.data.offers : (Array.isArray(o.value.data) ? o.value.data : []))
        : [];
      setOffers(offerList);
    }).finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { refresh(); }, [refresh]);

  return { tables, menu, favorites, offers, loading, refresh };
}
