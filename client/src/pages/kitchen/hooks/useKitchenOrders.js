import { useState, useEffect, useCallback, useRef } from 'react';
import axios from '../../../api/axiosInstance.js';
import { playOverdueBeep, getMinutesRemaining, TICK_MS } from '../kitchenUtils.js';

export default function useKitchenOrders({ restaurantId, railMode, activeStation, socket }) {
  const [orders, setOrders] = useState([]);
  const [cafeMakeNext, setCafeMakeNext] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [stockMap, setStockMap] = useState({});
  const overdueBeepPlayed = useRef(new Set());

  const fetchOrders = useCallback(() => {
    if (!restaurantId) return;
    const params = { status: 'received,preparing,ready,out_for_delivery', view: 'kitchen' };
    if (railMode && activeStation !== 'All') params.station = activeStation;
    axios
      .get(`/restaurants/${restaurantId}/orders`, { params })
      .then(({ data }) => {
        if (Array.isArray(data)) {
          setOrders(data);
          setCafeMakeNext(null);
        } else {
          setOrders(data.orders || []);
          setCafeMakeNext(
            data.batches != null
              ? { batches: data.batches, singles: data.singles || [], queued: data.queued || [], doneToday: data.doneToday ?? 0 }
              : null
          );
        }
      })
      .catch(() => setError('Failed to load orders'))
      .finally(() => setLoading(false));
  }, [restaurantId, railMode, activeStation]);

  // Tick for urgency recalculation
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), TICK_MS);
    return () => clearInterval(id);
  }, []);

  // Overdue beep
  useEffect(() => {
    const now = Date.now();
    orders.forEach((order) => {
      const rem = getMinutesRemaining(order, now);
      if (rem <= 0 && !overdueBeepPlayed.current.has(order._id)) {
        overdueBeepPlayed.current.add(order._id);
        playOverdueBeep();
      }
    });
  }, [orders, tick]);

  // Socket subscriptions
  useEffect(() => {
    if (!socket || !restaurantId) return;
    socket.on('order:new', () => fetchOrders());
    socket.on('order:updated', () => fetchOrders());
    socket.on('menu:stock_update', (data) => {
      if (data?.menuItemId != null) {
        setStockMap((prev) => ({ ...prev, [data.menuItemId]: data }));
      }
    });
    return () => { socket.off('order:new'); socket.off('order:updated'); socket.off('menu:stock_update'); };
  }, [socket, restaurantId, fetchOrders]);

  // Initial fetch
  useEffect(() => { fetchOrders(); }, [fetchOrders]);

  return { orders, cafeMakeNext, loading, error, setError, tick, stockMap, fetchOrders };
}
