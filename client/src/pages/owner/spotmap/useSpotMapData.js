import { useState, useEffect, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';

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
        refs: [{ orderId: o._id, itemId: item._id }],
      };

      // Voided lines and lines we can't safely re-add/merge stay as their own row.
      if (voided || !menuItemId) {
        result.push(line);
        continue;
      }

      const key = `${menuItemId}|${line.variantKey ?? ''}|${modSig(line.selectedModifiers)}|${line.price}`;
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
    ]).then(([t, m, f, o]) => {
      const menuItems = m.status === 'fulfilled'
        ? (Array.isArray(m.value.data) ? m.value.data : m.value.data.items || [])
        : [];
      setTables(t.status === 'fulfilled' ? (t.value.data.tables || t.value.data || []) : []);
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
