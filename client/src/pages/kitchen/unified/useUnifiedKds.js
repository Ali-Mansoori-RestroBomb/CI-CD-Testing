import { useCallback, useEffect, useRef, useState } from 'react';
import { kdsDone, kdsDoneMany, kdsUndo } from '../../../api/kds.js';

export const UNDO_MS = 10000;
const messageOf = (err, fallback) => err?.response?.data?.error || err?.message || fallback;

/**
 * Taps for the unified board. State is per card so an error or an Undo shows on
 * the ticket that was tapped — a banner at the top of a scrolled TV page is
 * invisible, which is how Benne Podi's taps looked dead.
 */
export default function useUnifiedKds({ restaurantId, fetchOrders, station }) {
  const [pending, setPending] = useState({});   // orderId -> true
  const [errors, setErrors] = useState({});     // orderId -> message
  const [undo, setUndo] = useState({});         // orderId -> itemIndexes[]
  const timers = useRef({});
  useEffect(() => () => Object.values(timers.current).forEach(clearTimeout), []);

  const setFor = (setter, id, value) => setter((m) => {
    const next = { ...m };
    if (value === undefined) delete next[id]; else next[id] = value;
    return next;
  });

  const offerUndo = useCallback((orderId, itemIndexes) => {
    clearTimeout(timers.current[orderId]);
    setFor(setUndo, orderId, itemIndexes);
    timers.current[orderId] = setTimeout(() => setFor(setUndo, orderId, undefined), UNDO_MS);
  }, []);

  const done = useCallback(async (order, itemIndexes) => {
    const id = order._id;
    setFor(setErrors, id, undefined);
    setFor(setPending, id, true);
    try {
      await kdsDone(restaurantId, id, { itemIndexes, station: station === 'All' ? null : station });
      const touched = itemIndexes === 'all'
        ? order.items.map((it, i) => ((it.preparedQty || 0) < (it.quantity || 1) && it.billAdjustment?.voided !== true ? i : null)).filter((i) => i != null)
        : itemIndexes;
      offerUndo(id, touched);
      await fetchOrders();
    } catch (err) {
      setFor(setErrors, id, messageOf(err, 'Could not mark done — try again'));
    } finally {
      setFor(setPending, id, undefined);
    }
  }, [restaurantId, fetchOrders, station, offerUndo]);

  const undoTap = useCallback(async (orderId) => {
    const itemIndexes = undo[orderId];
    if (!itemIndexes) return;
    clearTimeout(timers.current[orderId]);
    setFor(setUndo, orderId, undefined);
    try {
      await kdsUndo(restaurantId, orderId, itemIndexes);
      await fetchOrders();
    } catch (err) {
      setFor(setErrors, orderId, messageOf(err, 'Could not undo'));
    }
  }, [restaurantId, fetchOrders, undo]);

  const doneMany = useCallback(async (entries) => {
    try {
      const res = await kdsDoneMany(restaurantId, entries.map(({ orderId, itemIndex }) => ({ orderId, itemIndex })), station === 'All' ? null : station);
      for (const f of res?.failed || []) setFor(setErrors, f.orderId, f.error);
      await fetchOrders();
    } catch (err) {
      for (const e of entries) setFor(setErrors, e.orderId, messageOf(err, 'Could not mark done — try again'));
    }
  }, [restaurantId, fetchOrders, station]);

  return { pending, errors, undo, done, undoTap, doneMany };
}
