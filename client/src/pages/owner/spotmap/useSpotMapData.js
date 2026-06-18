import { useState, useEffect, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';

const COLORS = {
  free:        { key: 'free',     label: 'Free',      dot: '#22c55e', border: '#22c55e', tint: '#ffffff', text: '#16a34a' },
  received:    { key: 'making',   label: 'Making',    dot: '#f59e0b', border: '#f59e0b', tint: '#fffbeb', text: '#b45309' },
  preparing:   { key: 'making',   label: 'Making',    dot: '#f59e0b', border: '#f59e0b', tint: '#fffbeb', text: '#b45309' },
  ready:       { key: 'ready',    label: 'Ready',     dot: '#3b82f6', border: '#3b82f6', tint: '#eff6ff', text: '#1d4ed8' },
  pending_bill:{ key: 'bill',     label: 'Bill asked',dot: '#6b7280', border: '#6b7280', tint: '#ffffff', text: '#374151' },
  takeaway:    { key: 'takeaway', label: 'Takeaway',  dot: '#fb923c', border: '#fb923c', tint: '#fff7ed', text: '#c2410c' },
};

export function statusColor(status) {
  return COLORS[status] || COLORS.free;
}

export function useSpotMapData(restaurantId) {
  const [tables, setTables] = useState([]);
  const [menu, setMenu] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [counterOrders, setCounterOrders] = useState([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(() => {
    if (!restaurantId) return;
    Promise.allSettled([
      axios.get(`/restaurants/${restaurantId}/orders/active-by-table`),
      axios.get(`/restaurants/${restaurantId}/menu/items`),
      axios.get(`/restaurants/me/frequent-items`),
      axios.get(`/restaurants/${restaurantId}/orders`, { params: { status: 'received,preparing,ready', scope: 'counter' } }),
    ]).then(([t, m, f, o]) => {
      const menuItems = m.status === 'fulfilled' ? (Array.isArray(m.value.data) ? m.value.data : m.value.data.items || []) : [];
      setTables(t.status === 'fulfilled' ? (t.value.data.tables || t.value.data || []) : []);
      setMenu(menuItems);
      const fav = f.status === 'fulfilled' && Array.isArray(f.value.data) ? f.value.data : [];
      setFavorites(fav.length ? fav : menuItems);
      const orders = o.status === 'fulfilled' ? (o.value.data.orders || o.value.data || []) : [];
      setCounterOrders(orders.filter((x) => x.orderType === 'counter' && x.status !== 'served' && x.status !== 'delivered' && x.status !== 'cancelled'));
    }).finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { refresh(); }, [refresh]);

  return { tables, menu, favorites, counterOrders, loading, refresh };
}
