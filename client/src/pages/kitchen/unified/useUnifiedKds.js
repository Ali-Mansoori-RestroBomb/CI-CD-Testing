import { useCallback, useEffect, useRef, useState } from 'react';
import { kdsDone, kdsDoneMany, kdsUndo, kdsServe } from '../../../api/kds.js';

export const UNDO_MS = 10000;
const messageOf = (err, fallback) => err?.response?.data?.error || err?.message || fallback;

/**
 * Taps for the unified board. State is per card so an error or an Undo shows on
 * the ticket that was tapped — a banner at the top of a scrolled TV page is
 * invisible, which is how Benne Podi's taps looked dead.
 *
 * `orders` (the board's current order list) is only used to prune `errors`/
 * `undo` for ids that have left the board — fix round 1 item 6: a `done-many`
 * failure otherwise sat in state forever, ready to resurface on an unrelated
 * order id that later re-entered the board.
 */
export default function useUnifiedKds({ restaurantId, fetchOrders, station, orders }) {
  const [pending, setPending] = useState({});       // orderId -> true
  const [batchPending, setBatchPending] = useState({}); // batchKey -> true
  const [errors, setErrors] = useState({});         // orderId -> message
  const [undo, setUndo] = useState({});             // orderId -> itemIndexes[]
  const timers = useRef({});
  const mountedRef = useRef(true);
  // Set true in the effect body, not only by useRef's initial value: StrictMode
  // (on in client/src/main.jsx) mounts, unmounts and mounts again in development,
  // and a ref left false by that first cleanup made every tap skip its Undo and
  // never clear "Saving…".
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      Object.values(timers.current).forEach(clearTimeout);
    };
  }, []);

  // Fix round 1 item 6: once an order leaves the board (served, cancelled, or
  // simply out of the kitchen's open set) any error or pending Undo for it is
  // dead weight that could otherwise resurface if an id were ever reused.
  useEffect(() => {
    const ids = new Set((orders || []).map((o) => String(o._id)));
    setErrors((m) => {
      const next = {};
      for (const [id, v] of Object.entries(m)) if (ids.has(id)) next[id] = v;
      return Object.keys(next).length === Object.keys(m).length ? m : next;
    });
    setUndo((m) => {
      const next = {};
      for (const [id, v] of Object.entries(m)) if (ids.has(id)) next[id] = v;
      return Object.keys(next).length === Object.keys(m).length ? m : next;
    });
  }, [orders]);

  const setFor = (setter, id, value) => setter((m) => {
    const next = { ...m };
    if (value === undefined) delete next[id]; else next[id] = value;
    return next;
  });

  const offerUndo = useCallback((orderId, itemIndexes) => {
    if (!mountedRef.current) return; // item 7: no timer after unmount
    clearTimeout(timers.current[orderId]);
    setFor(setUndo, orderId, itemIndexes);
    timers.current[orderId] = setTimeout(() => {
      delete timers.current[orderId]; // item 7: don't leave a fired timer around
      setFor(setUndo, orderId, undefined);
    }, UNDO_MS);
  }, []);

  const done = useCallback(async (order, itemIndexes) => {
    const id = order._id;
    setFor(setErrors, id, undefined);
    setFor(setPending, id, true);
    try {
      const res = await kdsDone(restaurantId, id, { itemIndexes, station: station === 'All' ? null : station });
      // Fix round 1 item 4: trust the server's own account of what landed
      // (`kdsTouched`) instead of recomputing it client-side from the pre-tap
      // order — a client guess is blind to the station filter, the rail course
      // filter, and any staleness, and could offer Undo for lines this tap
      // never reached.
      const touched = Array.isArray(res?.kdsTouched) ? res.kdsTouched : [];
      // The server always refuses undo once Swiggy/Zomato has been told an
      // order is ready — don't dangle a button that can only ever 409.
      const aggregatorReady = res?.status === 'ready' && (res?.source === 'swiggy' || res?.source === 'zomato');
      if (touched.length && !aggregatorReady) offerUndo(id, touched);
      if (mountedRef.current) await fetchOrders();
    } catch (err) {
      if (mountedRef.current) setFor(setErrors, id, messageOf(err, 'Could not mark done — try again'));
    } finally {
      if (mountedRef.current) setFor(setPending, id, undefined);
    }
  }, [restaurantId, fetchOrders, station, offerUndo]);

  const undoTap = useCallback(async (orderId) => {
    const itemIndexes = undo[orderId];
    if (!itemIndexes) return;
    clearTimeout(timers.current[orderId]);
    delete timers.current[orderId];
    setFor(setUndo, orderId, undefined);
    setFor(setErrors, orderId, undefined);
    try {
      await kdsUndo(restaurantId, orderId, itemIndexes);
      if (mountedRef.current) await fetchOrders();
    } catch (err) {
      if (mountedRef.current) setFor(setErrors, orderId, messageOf(err, 'Could not undo'));
    }
  }, [restaurantId, fetchOrders, undo]);

  // Fix round 1 item 2: Served now goes through this hook (same per-order
  // pending + error treatment as every other tap) instead of
  // useKitchenActions.updateStatus, whose errors land on the page banner and
  // which had no pending state to stop a double-tap.
  const serve = useCallback(async (order) => {
    const id = order._id;
    setFor(setErrors, id, undefined);
    setFor(setPending, id, true);
    try {
      await kdsServe(restaurantId, id);
      if (mountedRef.current) await fetchOrders();
    } catch (err) {
      if (mountedRef.current) setFor(setErrors, id, messageOf(err, 'Could not mark served — try again'));
    } finally {
      if (mountedRef.current) setFor(setPending, id, undefined);
    }
  }, [restaurantId, fetchOrders]);

  const doneMany = useCallback(async (entries, batchKey) => {
    if (batchKey) setFor(setBatchPending, batchKey, true);
    for (const e of entries) setFor(setErrors, e.orderId, undefined);
    try {
      const res = await kdsDoneMany(restaurantId, entries.map(({ orderId, itemIndex }) => ({ orderId, itemIndex })), station === 'All' ? null : station);
      for (const f of res?.failed || []) setFor(setErrors, f.orderId, f.error);
      if (mountedRef.current) await fetchOrders();
    } catch (err) {
      for (const e of entries) setFor(setErrors, e.orderId, messageOf(err, 'Could not mark done — try again'));
    } finally {
      if (batchKey && mountedRef.current) setFor(setBatchPending, batchKey, undefined);
    }
  }, [restaurantId, fetchOrders, station]);

  return { pending, batchPending, errors, undo, done, undoTap, serve, doneMany };
}
