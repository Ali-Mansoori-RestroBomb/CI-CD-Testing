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

  // Returns the promise: this is the callback the KDS hands to usePullToRefresh, and
  // the gesture races it against the 10s cap. Returning undefined resolved that race
  // instantly, so the arrow span the 400ms floor and stopped while the board was
  // still loading.
  const fetchOrders = useCallback(() => {
    if (!restaurantId) return Promise.resolve();
    const params = { status: 'received,preparing,ready,out_for_delivery', view: 'kitchen' };
    // Not gated on railMode any more: a cafe or QSR has stations too (coffee
    // counter, food counter, dessert station) and used to be unable to split a
    // board between them, because it never asked. 'All' still sends nothing, so
    // the default board on every outlet is unchanged.
    if (activeStation && activeStation !== 'All') params.station = activeStation;
    return axios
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

  // Statuses the fetch filter accepts — orders outside this set should not
  // remain in local state after a socket update.
  const FETCH_FILTER_STATUSES = new Set(['received', 'preparing', 'ready', 'out_for_delivery']);

  // Socket subscriptions
  useEffect(() => {
    if (!socket || !restaurantId) return;
    socket.on('order:new', () => fetchOrders());
    // When an order:updated event arrives with the updated order payload, check
    // if it has transitioned to a status outside our fetch filter (e.g. served,
    // delivered, cancelled). If so, remove it from local state immediately
    // rather than waiting for the next full re-fetch — this prevents stale
    // "served" cards from lingering on the board during the race-condition
    // window between the server flip and the completed re-fetch.
    socket.on('order:updated', (payload) => {
      if (payload?._id && !FETCH_FILTER_STATUSES.has(payload.status)) {
        // Terminal status: remove this order from local state now
        setOrders((prev) => prev.filter((o) => String(o._id) !== String(payload._id)));
      } else {
        // Active status (or no payload): re-fetch as before
        fetchOrders();
      }
    });
    socket.on('menu:stock_update', (data) => {
      if (data?.menuItemId != null) {
        setStockMap((prev) => ({ ...prev, [data.menuItemId]: data }));
      }
    });
    return () => { socket.off('order:new'); socket.off('order:updated'); socket.off('menu:stock_update'); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, restaurantId, fetchOrders]);

  // Initial fetch
  useEffect(() => { fetchOrders(); }, [fetchOrders]);

  return { orders, cafeMakeNext, loading, error, setError, tick, stockMap, fetchOrders };
}
