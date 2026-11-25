import { useState, useEffect, useCallback, useRef } from 'react';
import axios from '../../../api/axiosInstance.js';
import { idbAll } from '../../../services/offlineDb.js';
import { readCache } from '../../../services/offlineCache.js';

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
    // An op we have given up on must not shape the grid any more. It stays on the
    // device for recovery, but the server is the truth from here.
    if (op.deadLettered) continue;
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
      // ONLY while the op has never failed. This override blanks a spot to Free
      // with a zero total, so it destroys information rather than adding any — and
      // a bill_done that has already been rejected once ("No open session for this
      // table") can never apply, yet it was still freezing that spot on every
      // render, for ever. A create_order overlay below is additive and survives a
      // transient failure; this one does not get that benefit of the doubt.
      if (!Number(op.attempts)) settled.add(String(op.tableId));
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
  seated:      { key: 'seated',   label: 'Seated',     dot: '#9ca3af', border: '#9ca3af', tint: '#ffffff', text: '#6b7280', dashed: true },
  bill_due:    { key: 'bill',     label: 'Bill due',   dot: '#6b7280', border: '#6b7280', tint: '#ffffff', text: '#374151' },
  bill_asked:  { key: 'bill',     label: 'Bill asked', dot: '#6b7280', border: '#6b7280', tint: '#ffffff', text: '#374151' },
  bill_printed:{ key: 'bill',     label: 'Bill printed', dot: '#8b5cf6', border: '#8b5cf6', tint: '#f5f3ff', text: '#6d28d9' },
  takeaway:    { key: 'takeaway', label: 'Takeaway',   dot: '#fb923c', border: '#fb923c', tint: '#fff7ed', text: '#c2410c' },
};

export function statusColor(status) {
  return COLORS[status] || COLORS.free;
}

/**
 * #308: the waiter / assistance call on a tile, or null.
 *
 * Deliberately NOT a `status` value. A table can be Making AND calling a
 * waiter; one enum cannot say both, and whichever won would hide the other.
 *
 * Keyed off `assistanceRequested`, which the server sends only when
 * `flags.assistAlerts` is on — a bare timestamp on an older payload lights
 * nothing. An unrecognised type reads as a waiter call rather than vanishing:
 * a call we cannot label is still a call.
 */
export function assistanceView(t) {
  if (!t?.assistanceRequested) return null;
  return t.assistanceType === 'assistance'
    ? { type: 'assistance', label: 'Help' }
    : { type: 'waiter', label: 'Waiter' };
}

/** Derived view-state for a spot tile: occupied/overdue/startedAt + its status colour. */
export function spotTileView(t, { now = Date.now(), limitMin = 30, bufferMin = 5 } = {}) {
  const color = statusColor(t.status);
  const occupied = !!t.status && t.status !== 'free';
  const startedAt = occupied && t.sessionStartedAt ? new Date(t.sessionStartedAt).getTime() : null;
  const overdue = startedAt ? isOverdue(startedAt, now, t.prepMinutes, limitMin, bufferMin) : false;
  return { occupied, overdue, startedAt, color, assistance: assistanceView(t) };
}

const RUNNING_STATUSES = ['received', 'preparing', 'ready'];
const isFreeSpot = (t) => !t.status || t.status === 'free';
// "Money owed". pending_bill is the flag-off value (and what the offline hub's
// bundled client still emits): it matches exactly as it always did, with no paid
// check, so flag-off stays byte-identical. Only the three new statuses exclude a
// paid-but-open session, which owes nothing.
const NEW_BILL_STATUSES = ['bill_due', 'bill_asked', 'bill_printed'];
const isBillSpot = (t) =>
  t.status === 'pending_bill' ||
  (NEW_BILL_STATUSES.includes(t.status) && t.sessionPaymentStatus !== 'paid');

/** Spot-grid filter definitions. Order drives the chip row. */
export const SPOT_FILTERS = [
  { key: 'all',     label: 'All',     match: () => true },
  { key: 'free',    label: 'Free',    match: isFreeSpot },
  { key: 'running', label: 'Running', match: (t) => RUNNING_STATUSES.includes(t.status) },
  { key: 'bill',    label: 'Bill',    match: isBillSpot },
  // #308. Matches on the call, NOT on a status — a calling table keeps whatever
  // status it already had, so this chip cuts across all the others.
  { key: 'assist',  label: 'Assist',  match: (t) => !!t.assistanceRequested },
];

/** Tally spots into { all, free, running, bill, assist }. Null-safe. */
export function spotCounts(tables) {
  const out = { all: 0, free: 0, running: 0, bill: 0, assist: 0 };
  for (const t of tables || []) {
    out.all++;
    if (isFreeSpot(t)) out.free++;
    else if (RUNNING_STATUSES.includes(t.status)) out.running++;
    else if (isBillSpot(t)) out.bill++;
    // #308: counted SEPARATELY, not in the else-chain above — a calling table
    // is already counted in its own status bucket and must stay there.
    if (t.assistanceRequested) out.assist++;
  }
  return out;
}

/** Filter tables by a SPOT_FILTERS key (unknown key → all). */
export function filterSpots(tables, key) {
  const f = SPOT_FILTERS.find((x) => x.key === key) || SPOT_FILTERS[0];
  return (tables || []).filter(f.match);
}

/**
 * Channel badge for a counter-tray tile. Counter orders all persist as
 * orderType:'counter' but arrive via different surfaces (`Order.intake`):
 * a customer's kiosk or self-order QR vs. a staff punch. Distinguish the
 * self-serve ones so the counter can tell a Kiosk / QR order apart from a
 * staff-punched takeaway. Returns null for POS punches (plain takeaway).
 */
export function intakeChannel(intake) {
  if (intake === 'kiosk') return { label: 'Kiosk', bg: '#eef2ff', fg: '#4338ca', border: '#c7d2fe' };
  if (intake === 'self_qr') return { label: 'QR', bg: '#ecfeff', fg: '#0e7490', border: '#a5f3fc' };
  return null;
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
        taxExempt: item.taxExempt === true,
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
  // The live overlay needs item names, and refreshTables must not re-download
  // the menu just to read them.
  const menuRef = useRef([]);

  const refresh = useCallback(async () => {
    if (!restaurantId) return;
    const urls = {
      tables: `/restaurants/${restaurantId}/orders/active-by-table`,
      menu: `/restaurants/${restaurantId}/menu/order-items`,
      fav: `/restaurants/me/frequent-items`,
      offers: `/restaurants/${restaurantId}/offers?activeOnly=true`,
    };
    // Normalise the 4 payloads → state. Shared by the cache paint and the network revalidate.
    const apply = async (tData, mData, fData, oData) => {
      const menuItems = Array.isArray(mData) ? mData : (mData?.items || []);
      const baseTables = tData?.tables || tData || [];
      setTables(await withOfflineOrders(baseTables, menuItems));
      setMenu(menuItems);
      menuRef.current = menuItems;
      const fav = Array.isArray(fData) ? fData : [];
      setFavorites(fav.length ? fav : menuItems);
      const offerList = Array.isArray(oData?.offers) ? oData.offers : (Array.isArray(oData) ? oData : []);
      setOffers(offerList);
    };

    // 1) Cache-first paint — render last-known data INSTANTLY (no spinner) even on a slow link.
    const [ct, cm, cf, co] = await Promise.all([readCache(urls.tables), readCache(urls.menu), readCache(urls.fav), readCache(urls.offers)]);
    if (cm != null) {
      await apply(ct, cm, cf, co);
      setLoading(false);
    }

    // 2) Revalidate from the network in the background; repaint with fresh data as it lands.
    const revalidate = Promise.allSettled([axios.get(urls.tables), axios.get(urls.menu), axios.get(urls.fav), axios.get(urls.offers)])
      .then(([t, m, f, o]) => apply(
        t.status === 'fulfilled' ? t.value.data : ct,
        m.status === 'fulfilled' ? m.value.data : cm,
        f.status === 'fulfilled' ? f.value.data : cf,
        o.status === 'fulfilled' ? o.value.data : co,
      ))
      .finally(() => setLoading(false));

    // Returned, not awaited-in-place: SpotMapPage hands `refresh` to usePullToRefresh,
    // which races it against the 10s cap. Resolving as soon as the cache had painted
    // settled the arrow on the 400ms floor while the four requests were still out. The
    // cache-first paint above is deliberately still *before* this, so nothing about
    // when the screen renders changes — only when the caller's promise settles.
    return revalidate;
  }, [restaurantId]);

  /**
   * Just the spot grid — the ONLY thing that changes order-to-order.
   *
   * refresh() re-downloads the whole menu, the offers and the favourites every
   * time. That runs on every order event (2s throttle) and every 15s, and the
   * menu alone is 124 KB at 9 Teas Cafe and 208 KB at Bestie Toastie. On a busy
   * counter that is megabytes a minute per tablet, and the punch POST queues
   * behind it — the browser allows only ~6 connections per host and each
   * refresh was taking four of them.
   *
   * The menu, offers and favourites still load on mount and on any action that
   * can change them.
   */
  const refreshTables = useCallback(async () => {
    if (!restaurantId) return;
    const url = `/restaurants/${restaurantId}/orders/active-by-table`;
    try {
      const { data } = await axios.get(url);
      const baseTables = data?.tables || data || [];
      setTables(await withOfflineOrders(baseTables, menuRef.current));
    } catch {
      /* keep the last good grid — a failed poll must not blank the floor */
    }
  }, [restaurantId]);

  useEffect(() => { refresh(); }, [refresh]);

  return { tables, menu, favorites, offers, loading, refresh, refreshTables };
}
