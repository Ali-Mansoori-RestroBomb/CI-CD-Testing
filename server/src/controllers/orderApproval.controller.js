/**
 * orderApproval.controller.js
 *
 * General Accept / Reject endpoints for ANY pending_approval order
 * (dine-in or room).  Auth gate: owner / manager / cashier / kitchen / supervisor.
 *
 * Approve  → received  + deferred emit/print (mirrors roomService.approveOrder).
 * Reject   → rejected  + restore stock        (fixes latent room-service gap too).
 *
 * The shared helper `restoreOrderStock` is exported so roomService.rejectOrder
 * can call it without duplicating the import dance.
 */

import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import TableSession from '../models/TableSession.js';
import { printOrderReceipt, PRINT_RESTAURANT_FIELDS } from '../services/printer.service.js';
import { shouldSkipAppBill } from '../utils/intake.js';
import { printOrderKOT } from '../services/kot.service.js';
import { sendPushForNewOrder } from '../services/push.service.js';
import { routeOrderRestore } from '../services/v2/stockRouter.js';
import { withWholeOrderRestoreClaim } from '../services/v2/orderStockClaim.js';
import { emitToBoards } from '../sockets/rooms.js';

// ── Shared restore helper ────────────────────────────────────────────────────

/**
 * Restore ingredient stock for a rejected / cancelled pending order.
 * Non-fatal: logs errors but does not propagate them so the caller
 * can still return a success response.
 *
 * Claimed, once per bill. A bill can die more than once — this Reject, then a
 * status PATCH to `cancelled` (which `updateOrderStatus` still accepts on an
 * already-rejected order), then Dyno reporting 6 — and each path used to hand
 * the whole bill back again. Per-item voids and decrements do NOT come through
 * here and are deliberately unguarded.
 *
 * The claim is released again if the restore throws, so a transient failure does
 * not spend the one restore this bill is owed — see `withWholeOrderRestoreClaim`.
 *
 * @param {import('mongoose').Document} order  - hydrated Order doc (has .items)
 * @param {string|import('mongoose').Types.ObjectId} restaurantId
 * @param {{ performedBy?: string }} opts
 */
export async function restoreOrderStock(order, restaurantId, opts = {}) {
  try {
    await withWholeOrderRestoreClaim(order, () =>
      routeOrderRestore(order, restaurantId, { performedBy: opts.performedBy }));
  } catch (err) {
    console.error('[orderApproval] stock restore failed (non-fatal):', err.message);
  }
}

/**
 * Everything a reject owes the rest of the system once the order is `rejected`.
 * Shared by this controller and roomService.rejectOrder.
 *
 * 1. Tell everyone. The dashboards / Fast POS / KDS board rooms get
 *    `order:updated` too, not only the diner, so no screen keeps a stale ticket
 *    until its next poll.
 * 2. Free the spot. The spot map marks a table occupied by an open TableSession
 *    (endedAt: null), not by order status. Rejecting the table's only order left
 *    that session open with nothing live in it, and getActiveOrdersByTable reads
 *    "open session, no active order" as 'pending_bill', so the table showed
 *    "Bill asked" with the rejected amount (#311, Sip & Kush 2026-11-23). Same
 *    rule as cancelOrder step 8: close it when no billable order remains.
 *
 *    Unlike cancelOrder this does NOT emit `session:closed`. The PWA treats that
 *    as "your visit is over" and shows the goodbye screen. A diner whose first
 *    order was declined should see the reason and be able to order again, and
 *    the next order simply opens a new session.
 *
 * Non-fatal: the reject has already happened, so a failure here is logged rather
 * than turned into a 500 for a request that did its job.
 *
 * @param {import('socket.io').Server|null} io
 * @param {string} restaurantId
 * @param {import('mongoose').Document} order - the rejected order
 * @param {{ closedBy?: string }} [opts]
 */
export async function afterOrderRejected(io, restaurantId, order, opts = {}) {
  if (io) {
    const payload = order.toObject();
    emitToBoards(io, restaurantId, 'order:updated', payload);
    io.of('/customer').to(`order:${order._id}`).emit('order:updated', payload);
  }
  if (!order.sessionId) return;
  try {
    const billableRemaining = await Order.countDocuments({
      restaurantId,
      sessionId: order.sessionId,
      status: { $nin: ['cancelled', 'rejected'] },
    });
    if (billableRemaining === 0) {
      await TableSession.updateOne(
        { _id: order.sessionId, endedAt: null },
        { $set: { endedAt: new Date(), closedBy: opts.closedBy || 'reject' } },
      );
    }
  } catch (err) {
    console.error('[orderApproval] closing session after reject failed (non-fatal):', err.message);
  }
}

// ── Controller handlers ──────────────────────────────────────────────────────

/**
 * PATCH /restaurants/:restaurantId/orders/:orderId/approve
 *
 * Atomically transitions pending_approval → received (or 409 if already gone).
 * Replays the deferred kitchen emit + print that was held at createOrder time.
 */
export async function approveOrder(req, res, next) {
  try {
    const { restaurantId, orderId } = req.params;
    const staffId = req.user?.id;

    const order = await Order.findOneAndUpdate(
      { _id: orderId, restaurantId, status: 'pending_approval' },
      {
        $set: {
          status: 'received',
          captainActedBy: staffId,
          captainActedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!order) {
      return res.status(409).json({ error: 'Order is not pending approval' });
    }

    // Replay the deferred work (same block as roomService.approveOrder)
    const restaurant = await Restaurant.findById(restaurantId).select(PRINT_RESTAURANT_FIELDS).lean();
    const io = req.app.get('io');
    if (io) {
      const payload = order.toObject();
      emitToBoards(io, restaurantId, 'order:new', payload);
      io.of('/customer').to(`order:${orderId}`).emit('order:updated', payload);
    }
    sendPushForNewOrder(restaurantId, order).catch((err) =>
      console.error('[push] New-order notification failed:', err.message)
    );
    // An outlet that holds app orders for approval prints the bill HERE, not at
    // punch — which is exactly how La Tinns kept getting bills with
    // skipForAppOrders on (2026-11-13). Same rule, one source.
    if (!shouldSkipAppBill(order, restaurant)) await printOrderReceipt(order, restaurant);
    await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });

    return res.json(order);
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /restaurants/:restaurantId/orders/:orderId/reject
 *
 * Atomically transitions pending_approval → rejected (or 409 if already gone).
 * Requires a rejection reason in req.body.captainNote or req.body.reason.
 * Restores reserved ingredient stock (recipe + packaging).
 */
export async function rejectOrder(req, res, next) {
  try {
    const { restaurantId, orderId } = req.params;
    const staffId = req.user?.id;
    const reason = req.body?.captainNote || req.body?.reason;

    if (!reason || !String(reason).trim()) {
      return res.status(400).json({ error: 'Rejection reason required' });
    }

    const order = await Order.findOneAndUpdate(
      { _id: orderId, restaurantId, status: 'pending_approval' },
      {
        $set: {
          status: 'rejected',
          captainNote: String(reason).trim().slice(0, 500),
          captainActedBy: staffId,
          captainActedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!order) {
      return res.status(409).json({ error: 'Order is not pending approval' });
    }

    // Restore stock reserved at order-creation time
    await restoreOrderStock(order, restaurantId, { performedBy: staffId });

    // Notify customer + boards, and free the table if nothing billable is left.
    await afterOrderRejected(req.app.get('io'), restaurantId, order, {
      closedBy: staffId?.toString() || req.user?.role,
    });

    return res.json(order);
  } catch (err) {
    next(err);
  }
}
