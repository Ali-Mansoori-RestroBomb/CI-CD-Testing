/**
 * The one code path that sends a delivery order out.
 *
 * Assignment names a rider; dispatch is what actually flips the order to
 * out_for_delivery, starts the delivery clock and tells the customer. Staff
 * (Orders / SpotMap) and the rider (Fleet app) both route through here so the
 * two surfaces cannot drift apart — every guard lives in this file and nowhere
 * else.
 */
import { getOrderPushContext, sendPushForOrder } from './push.service.js';
import { recordOrderAudit } from './orderAudit.service.js';
import { notifyRider } from './riderNotify.service.js';
import { emitToBoards } from '../sockets/rooms.js';

/** Statuses from which a run may still be sent out. */
const DISPATCHABLE = ['preparing', 'ready'];

/**
 * @param {import('mongoose').Document} order  Hydrated Order doc (not lean — this saves it)
 * @param {object}  opts
 * @param {'rider'|'staff'} opts.by
 * @param {import('mongoose').Types.ObjectId} [opts.userId]  Staff id or Rider id, per `by`
 * @param {boolean} [opts.force]   Staff-only: send out while still `preparing`
 * @param {object}  [opts.req]     For the audit row + `req.app.get('io')`
 * @returns {Promise<{ok: true, order: object} | {ok: false, status: number, error: string, code?: string}>}
 */
export async function dispatchDeliveryOrder(order, { by, userId = null, force = false, req = null } = {}) {
  if (!order) return { ok: false, status: 404, error: 'Order not found' };
  if (order.orderType !== 'delivery') {
    return { ok: false, status: 400, error: 'Only delivery orders can be dispatched' };
  }
  if (order.status === 'out_for_delivery') {
    return { ok: false, status: 409, error: 'Order is already out for delivery', code: 'already_dispatched' };
  }
  if (!DISPATCHABLE.includes(order.status)) {
    return { ok: false, status: 409, error: `Cannot dispatch an order that is ${order.status}` };
  }
  if (!order.delivery?.riderId) {
    return { ok: false, status: 409, error: 'Assign a rider before sending this out', code: 'no_rider' };
  }

  // A rider may only confirm pickup once the kitchen says the food exists. Staff may
  // override — they can see the counter — but it is recorded as an early dispatch.
  const early = order.status === 'preparing';
  if (early && (by === 'rider' || !force)) {
    return {
      ok: false,
      status: 409,
      error: 'The kitchen has not marked this order ready',
      code: 'not_ready',
    };
  }

  const now = new Date();
  order.status = 'out_for_delivery';
  order.delivery.dispatchedAt = now;
  order.delivery.dispatchedBy = by;
  order.delivery.dispatchedByUser = userId || undefined;
  order.delivery.dispatchedEarly = early;
  order.delivery.pickedUpAt = now; // mirror — actualDeliveryMinutes measures from here
  await order.save();

  if (req) {
    await recordOrderAudit({
      req,
      order,
      action: 'dispatch',
      changes: [{ field: 'status', from: early ? 'preparing' : 'ready', to: 'out_for_delivery' }],
      note: `by ${by}${order.delivery.riderName ? ` · ${order.delivery.riderName}` : ''}${early ? ' · before ready' : ''}`,
    });
  }

  const io = req?.app?.get?.('io');
  if (io) {
    const payload = order.toObject();
    emitToBoards(io, order.restaurantId, 'order:updated', payload);
    io.of('/customer').to(`order:${order._id}`).emit('order:updated', payload);
  }

  // The customer is told the food is on the way HERE, and only here — this is the
  // move that fixes the premature "out for delivery" push.
  try {
    const ctx = await getOrderPushContext(order);
    sendPushForOrder(order._id, 'Out for delivery', 'Your order is on the way.', ctx)
      .catch((err) => console.error('[push]', err.message));
  } catch (err) {
    console.warn('[dispatch] push context failed (non-fatal):', err?.message);
  }

  // Staff pressed "Send out" — tell the rider their run is live. A rider who
  // tapped Picked up themselves already knows.
  if (by === 'staff') {
    notifyRider(order.delivery.riderId, 'dispatched', { order }).catch(() => {});
  }

  return { ok: true, order };
}
