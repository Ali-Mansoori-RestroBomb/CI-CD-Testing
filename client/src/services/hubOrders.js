// client/src/services/hubOrders.js
import { useState, useEffect, useCallback, useRef } from 'react';
import axios from '../api/axiosInstance.js';
import { isHubOrigin } from './hubOrigin.js';

/**
 * Resolve each punched line to a dish name, from a menu.
 *
 * Byte-for-byte the rule `withNames` applies in print-agent-desktop/src/hub/ops.js, and
 * the same precedence the two existing offline surfaces already use
 * (`offlineOrders.js`'s `opItems` and `useSpotMapData.js:26`): a name the payload
 * carries wins (an open item typed at the till has no menuItemId at all), then the
 * menu, then "Item" — never a blank.
 *
 * It is needed because the punch payload deliberately carries no `name`: the cloud
 * stamps it from the real menu at save time (offlineOrders.js:23-28), and offline
 * there is no cloud. Without this the KDS rendered `×2 ` and the KOT printed `2 x `.
 */
function withNames(items, menuItems) {
  if (!Array.isArray(items)) return items;
  const nameById = new Map();
  for (const m of (menuItems || [])) {
    const id = m?._id ?? m?.id;
    if (id != null) nameById.set(String(id), m.name);
  }
  return items.map((it) => ({
    ...it,
    name: it?.name || nameById.get(String(it?.menuItemId)) || 'Item',
  }));
}

/**
 * Turn one op-log entry into the order shape the KDS renders.
 *
 * This MUST stay byte-for-byte the same rule as `opToOrder` in
 * `print-agent-desktop/src/hub/ops.js` — that is the ONE other place this shape gets
 * built, for the live socket path. Two implementations of one rule is the seam that
 * produced three separate defects in the previous plan (see that file's own comment).
 * `hubOrders.test.js`'s "shape parity with opToOrder" test checks the two cannot drift
 * by comparing this function's output keys against a fixture copied from that file,
 * and its name-resolution test runs both over the same op and the same menu.
 *
 * Like the hub side, this computes NOTHING — no prices, no totals, no tax. The
 * punching client already finished that and put the result in `op.payload`. Looking a
 * dish name up is not that kind of computation: it restores something the cloud would
 * have stamped and cannot.
 */
function buildOrder(op, menuItems) {
  const payload = op.payload || {};
  return {
    ...payload,
    ...(Array.isArray(payload.items) ? { items: withNames(payload.items, menuItems) } : {}),
    _id: `hub-${op.clientOpId}`,
    status: payload.status || 'received',
    createdAt: op.clientTs || op.receivedAt,
    offline: { ref: op.ref, clientOpId: op.clientOpId, deviceId: op.deviceId, seq: op.seq },
    _hubPending: true,
  };
}

/** Does this order carry the op's target — by order id (settle/cancel) or by table (bill_done)? */
function matchesTarget(order, op) {
  if (op.targetOrderId) return order._id === op.targetOrderId;
  if (op.tableId) return order.tableId === op.tableId;
  return false;
}

/**
 * Fold an ordered list of ops onto a list of orders.
 *
 * The one place both the live socket path and the catch-up fetch converge: a live
 * `order:new`/`order:updated` event re-triggers a catch-up fetch (`useHubOrders`
 * below), so both eventually hand their ops to this same function — a reconnect
 * lands the board in exactly the state it would have reached had it never dropped.
 *
 * Idempotent on `clientOpId`: a `create_order` op whose `hub-<clientOpId>` id is
 * already on the board is skipped rather than re-added, which is also what keeps a
 * replayed create from clobbering a settle/cancel that landed on it since. The other
 * op types (settle, bill_done, cancel, transfer_session) are naturally idempotent —
 * setting the same status or the same table twice changes nothing further.
 *
 * `ops` need not arrive in order; this sorts by `seq` before folding, so out-of-order
 * delivery (or a caller that doesn't bother to sort) can never build an order before
 * the create it depends on has been seen.
 *
 * `menuItems` is the shop's menu, used to give each punched line its dish name (the
 * payload carries none — see `withNames`). Optional, and the same third argument shape
 * `opToOrder` takes, so the two builders stay mirror images: a caller with no menu yet
 * still gets a board, with lines reading "Item" rather than blank.
 */
export function mergeOps(existing, ops, menuItems) {
  const sorted = [...(ops || [])].sort((a, b) => (Number(a?.seq) || 0) - (Number(b?.seq) || 0));
  let orders = existing || [];

  for (const op of sorted) {
    if (!op || typeof op !== 'object') continue;
    switch (op.opType) {
      case 'create_order': {
        const id = `hub-${op.clientOpId}`;
        if (orders.some((o) => o._id === id)) break; // already on the board — replay is a no-op
        orders = [...orders, buildOrder(op, menuItems)];
        break;
      }
      case 'settle':
      case 'bill_done': {
        orders = orders.map((o) => (matchesTarget(o, op) ? { ...o, status: 'settled' } : o));
        break;
      }
      case 'cancel': {
        orders = orders.map((o) => (matchesTarget(o, op) ? { ...o, status: 'cancelled' } : o));
        break;
      }
      case 'transfer_session': {
        orders = orders.map((o) => (o.tableId === op.tableId ? { ...o, tableId: op.targetTableId } : o));
        break;
      }
      default:
        // An opType this board doesn't know — ignored, never thrown. A hub can be
        // running an older/newer build than the client; an unrecognised op must not
        // take the board down.
        break;
    }
  }
  return orders;
}

/**
 * Apply the drain's temp→real id mapping (`order:synced` — Task 7's `drainOpLog`,
 * fanned out by `emitSynced` in print-agent-desktop/src/hub/server.js).
 *
 * A ticket showing the device reference ("A-3", from `offline.ref`) switches to its
 * real `orderNumber` the moment the hub confirms the cloud accepted it — without this,
 * every hub-origin ticket would carry only a local reference for the rest of the
 * shift, even long after connectivity came back. `serverId` is deliberately NOT
 * written onto `_id` here: `_id` is `hub-<clientOpId>` for the life of the ticket on
 * this board (every other piece of local state — waves, station assignments — keys off
 * it), and swapping it out from under the board would break exactly what this update
 * is trying to preserve continuity of.
 *
 * `result.status === 'failed'` is a TERMINAL drain failure (drain.js's own `emit?.`
 * on that branch, fix-round MINOR) — the cloud permanently rejected this op. It is
 * marked `_hubSyncFailed: true` rather than left looking identical to "still
 * pending": without this, a permanently-rejected order kept showing its local
 * reference for ever with no way to tell it apart from one that simply hasn't synced
 * yet. Deliberately does NOT change `status` or drop the order off `BOARD_STATUSES` —
 * the kitchen still has food to make regardless of what the cloud's bookkeeping
 * decided, so this is additive metadata for whichever surface (a future admin/ops
 * view) chooses to act on it, not a change to what the KDS shows today.
 */
export function applySynced(orders, result) {
  if (!result?.clientOpId) return orders;
  const id = `hub-${result.clientOpId}`;
  const failed = result.status === 'failed';
  return (orders || []).map((o) => (
    o._id === id
      ? {
          ...o,
          orderNumber: result.orderNumber ?? o.orderNumber,
          serverId: result.serverId ?? o.serverId,
          _hubPending: false,
          ...(failed ? { _hubSyncFailed: true, _hubSyncError: result.error || null } : {}),
        }
      : o
  ));
}

/** Statuses the board shows — the same set the cloud fetch itself filters to
 *  (`useKitchenOrders`'s `status: 'received,preparing,ready,out_for_delivery'`). A
 *  settled or cancelled order stays in local state (so a late-arriving op can still
 *  find it by id) but drops off what the KDS renders. */
const BOARD_STATUSES = new Set(['received', 'preparing', 'ready', 'out_for_delivery']);

/**
 * The shop's orders, as the hub knows them, live.
 *
 * Loads everything the hub has seen once (`GET /hub/ops?since=0`), then keeps up to
 * date two ways: a live `order:new`/`order:updated` event re-fetches everything since
 * the last seq it has seen (the exact same request the initial load makes, just with a
 * non-zero `since`) and folds the result through `mergeOps` — so a live event and a
 * reconnect's catch-up are, literally, the same code path. `order:synced` is handled
 * separately (`applySynced`): it is not an op in the hub's log, just a drain result.
 */
export function useHubOrders(socket) {
  // This hook is called unconditionally from KitchenDisplay.jsx (rules of hooks) even
  // off a hub origin — where it must do NOTHING. `loading` starts false and every
  // effect below bails on `isHubOrigin()` before touching the network or the socket,
  // so a real dashboard (every store running today) never sees a stray request to a
  // route ("/hub/ops") its own cloud server doesn't implement.
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(isHubOrigin());
  const [error, setError] = useState('');
  const sinceRef = useRef(0);
  // The shop's menu, for resolving dish names onto ops that carry none (Critical #3).
  // Held as a PROMISE, not a value, and awaited before each fold: a live `order:new`
  // re-runs `fetchSince`, and the menu must never be re-downloaded per ticket (it is
  // 124 KB at 9 Teas and 208 KB at Bestie Toastie — megabytes a minute per tablet) nor
  // race the ops it has to name. One request per mount, reused for the whole shift.
  const menuRef = useRef(null);

  const fetchSince = useCallback(async () => {
    if (!isHubOrigin()) { setLoading(false); return; }
    if (!menuRef.current) {
      // Its own try/catch, and never surfaced as an error: a menu that fails to load
      // means lines read "Item" (`withNames`'s last fallback), which is worse than the
      // dish name and far better than no board at all. The kitchen still gets tickets.
      menuRef.current = axios.get('/restaurants/me/menu/order-items')
        .then(({ data }) => (Array.isArray(data) ? data : data?.items || []))
        .catch(() => []);
    }
    try {
      const menuItems = await menuRef.current;
      const { data } = await axios.get('/hub/ops', { params: { since: sinceRef.current } });
      const ops = Array.isArray(data?.ops) ? data.ops : [];
      if (ops.length) {
        sinceRef.current = ops.reduce((max, o) => Math.max(max, Number(o?.seq) || 0), sinceRef.current);
        setOrders((prev) => mergeOps(prev, ops, menuItems));
      }
      setError('');
    } catch {
      setError('Failed to load orders');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchSince(); }, [fetchSince]);

  useEffect(() => {
    if (!isHubOrigin() || !socket) return;
    const catchUp = () => fetchSince();
    const onSynced = (result) => setOrders((prev) => applySynced(prev, result));
    socket.on('order:new', catchUp);
    socket.on('order:updated', catchUp);
    socket.on('order:synced', onSynced);
    return () => {
      socket.off('order:new', catchUp);
      socket.off('order:updated', catchUp);
      socket.off('order:synced', onSynced);
    };
  }, [socket, fetchSince]);

  return {
    // A "Skip KOT" punch is not the kitchen's to make — same rule as the cloud board's
    // Order.kotSkipped filter (#313). The op payload is the punch body, so the flag is here.
    orders: orders.filter((o) => BOARD_STATUSES.has(o.status) && o.skipKot !== true),
    loading,
    error,
    fetchOrders: fetchSince,
  };
}
