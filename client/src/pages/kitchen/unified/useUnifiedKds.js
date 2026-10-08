import { useCallback, useEffect, useRef, useState } from 'react';
import { kdsDone, kdsDoneMany, kdsUndo, kdsServe } from '../../../api/kds.js';

export const UNDO_MS = 10000;
/** How long a tap keeps its row locked waiting for the board to refresh after it landed. */
export const REFRESH_WAIT_MS = 8000;
const isTimeout = (err) => err?.code === 'ECONNABORTED' || /timeout/i.test(err?.message || '');
const messageOf = (err, fallback) => (isTimeout(err)
  ? "Didn't reach the kitchen server — tap again"
  : err?.response?.data?.error || err?.message || fallback);
/** Resolve when `p` settles or after `ms`, whichever is first — never rejects. */
const settleWithin = (p, ms) => Promise.race([
  Promise.resolve(p).catch(() => {}),
  new Promise((r) => setTimeout(r, ms)),
]);

// pending[orderId] is 'all' (All done / Served in flight — the whole card waits) or
// an array of row indexes in flight (only those rows wait; the rest stay tappable).
const addBusy = (cur, rows) => (rows === 'all' ? 'all' : cur === 'all' ? 'all' : [...new Set([...(cur || []), ...rows])]);
const removeBusy = (cur, rows) => {
  if (rows === 'all' || cur === 'all' || !cur) return undefined;
  const left = cur.filter((i) => !rows.includes(i));
  return left.length ? left : undefined;
};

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

  const busyKey = (itemIndexes) => (itemIndexes === 'all' ? 'all' : itemIndexes);
  const markBusy = (id, rows) => setPending((m) => ({ ...m, [id]: addBusy(m[id], rows) }));
  const clearBusy = (id, rows) => setPending((m) => {
    const next = { ...m }; const v = removeBusy(m[id], rows);
    if (v === undefined) delete next[id]; else next[id] = v;
    return next;
  });

  const done = useCallback(async (order, itemIndexes) => {
    const id = order._id;
    const rows = busyKey(itemIndexes);
    setFor(setErrors, id, undefined);
    markBusy(id, rows);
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
      // Wait for the board to show the tick — but not forever: a slow refresh
      // must not keep the row locked (the tap itself has already landed).
      if (mountedRef.current) await settleWithin(fetchOrders(), REFRESH_WAIT_MS);
    } catch (err) {
      if (mountedRef.current) setFor(setErrors, id, messageOf(err, 'Could not mark done — try again'));
    } finally {
      if (mountedRef.current) clearBusy(id, rows);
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
      if (mountedRef.current) await settleWithin(fetchOrders(), REFRESH_WAIT_MS);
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
    markBusy(id, 'all');
    try {
      await kdsServe(restaurantId, id);
      if (mountedRef.current) await settleWithin(fetchOrders(), REFRESH_WAIT_MS);
    } catch (err) {
      if (mountedRef.current) setFor(setErrors, id, messageOf(err, 'Could not mark served — try again'));
    } finally {
      if (mountedRef.current) clearBusy(id, 'all');
    }
  }, [restaurantId, fetchOrders]);

  const doneMany = useCallback(async (entries, batchKey) => {
    if (batchKey) setFor(setBatchPending, batchKey, true);
    for (const e of entries) setFor(setErrors, e.orderId, undefined);
    try {
      const res = await kdsDoneMany(restaurantId, entries.map(({ orderId, itemIndex }) => ({ orderId, itemIndex })), station === 'All' ? null : station);
      for (const f of res?.failed || []) setFor(setErrors, f.orderId, f.error);
      if (mountedRef.current) await settleWithin(fetchOrders(), REFRESH_WAIT_MS);
    } catch (err) {
      for (const e of entries) setFor(setErrors, e.orderId, messageOf(err, 'Could not mark done — try again'));
    } finally {
      if (batchKey && mountedRef.current) setFor(setBatchPending, batchKey, undefined);
    }
  }, [restaurantId, fetchOrders, station]);

  return { pending, batchPending, errors, undo, done, undoTap, serve, doneMany };
}
