import { ingestOne } from '../services/aggregatorSync.service.js';
import dynoClient from '../services/dynoClient.js';
import { getRingService } from '../services/aggregatorRing.singleton.js';
import { getSocketEmitter } from '../sockets/order.socket.js';

/**
 * POST /dyno — batch order webhook from Dyno. Body has already been parsed
 * from the raw Buffer by `verifyDynoHmac`, so `req.body` is a plain object
 * with an `orders` array.
 */
export async function receiveOrders(req, res) {
  const orders = Array.isArray(req.body?.orders) ? req.body.orders : [];
  const results = [];
  for (const order of orders) {
    try {
      const r = await ingestOne(order, {
        dynoClient,
        ringService: getRingService(),
        emit: getSocketEmitter(),
      });
      results.push(r);
    } catch (err) {
      console.error('webhook ingest failed', err);
      results.push({ status: 'error', reason: err.message });
    }
  }
  res.json({ received: orders.length, results });
}

/**
 * POST /dyno/status — status-update webhook. Maps upstream status to our
 * internal Order.status, cancels the ring timer if appropriate, and notifies
 * the dashboard via socket.
 */
export async function receiveStatusUpdate(req, res) {
  const { vendor, orderId, status } = req.body || {};
  if (!vendor || !orderId || !status) {
    return res.status(400).json({ error: 'missing fields' });
  }

  try {
    const mongoose = (await import('mongoose')).default;
    const Order = mongoose.model('Order');
    const order = await Order.findOne({ externalVendor: vendor, externalOrderId: orderId });
    if (!order) return res.json({ ok: false, reason: 'not_found' });

    const STATUS_MAP = { cancelled: 'cancelled', delivered: 'delivered' };
    const mapped = STATUS_MAP[status];
    if (!mapped) return res.json({ ok: true, reason: 'ignored' });

    // Noop if we already recorded this state (Dyno may retry the same status).
    if (order.status === mapped) return res.json({ ok: true, reason: 'noop' });
    // Don't transition out of a terminal state — user/our-side cancel wins over later upstream updates.
    const TERMINAL = new Set(['cancelled', 'delivered', 'served']);
    if (TERMINAL.has(order.status)) return res.json({ ok: false, reason: 'terminal_state' });

    order.status = mapped;
    await order.save();

    if (mapped === 'cancelled') {
      getRingService().cancel(String(order._id), 'cancelled_upstream');
    }
    getSocketEmitter()(String(order.restaurantId), 'order:updated', {
      orderId: String(order._id),
      status: mapped,
    });
    return res.json({ ok: true });
  } catch (err) {
    console.error('status update failed', err);
    return res.json({ ok: false, reason: 'internal_error' });
  }
}

export default { receiveOrders, receiveStatusUpdate };
