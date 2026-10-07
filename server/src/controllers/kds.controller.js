import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { applyDone, applyUndo, KdsTapError } from '../services/kds/kdsDone.js';
import { isUnifiedKds } from '../services/kds/kdsBoard.js';
import { enrichOrderPayloadWithQueuePosition } from '../services/queuePosition.service.js';
import { emitToBoards } from '../sockets/rooms.js';
import { recordOrderAudit } from '../services/orderAudit.service.js';
import { setDynoTargetStatus } from '../services/dynoStatusTransition.service.js';
import { sendPushForOrder, getOrderPushContext } from '../services/push.service.js';

/**
 * Unified kitchen board taps (spec 2026-10-07-unified-kds-design §2.4). Every
 * write is conditional on the updatedAt we read, so two screens tapping one
 * ticket can never lose a tick; on conflict we re-read and re-apply.
 */
const MAX_ATTEMPTS = 3;

function restaurantIdOf(req) {
  const rid = req.params.restaurantId;
  if (!rid || req.user?.restaurantId?.toString() !== rid) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return rid;
}

async function loadGate(restaurantId) {
  const r = await Restaurant.findById(restaurantId).select('flags.unifiedKds settings.kitchen.stations').lean();
  if (!isUnifiedKds(r)) throw new KdsTapError(404, 'unified_kds_off', 'The unified kitchen board is not on for this store');
  return r;
}

/**
 * Read → apply → conditional write, retried on conflict.
 *
 * The filter pins `updatedAt` to the value we just read, so a write only lands
 * if nobody else moved the order in between. The `$set.updatedAt` is forced
 * strictly later than both `Date.now()` and the read `updatedAt` (mongoose
 * timestamps disabled for this one write) — two taps landing in the same
 * millisecond must not produce an identical `updatedAt` a later stale write
 * could still match.
 *
 * @returns {Promise<{ order: object, result: object, prevStatus: string }>}
 */
async function tap(restaurantId, orderId, apply) {
  if (!mongoose.isValidObjectId(orderId)) throw new KdsTapError(404, 'not_found', 'Order not found');
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const current = await Order.findOne({ _id: orderId, restaurantId }).lean();
    if (!current) throw new KdsTapError(404, 'not_found', 'Order not found');
    const result = apply(current);
    const nextUpdatedAt = new Date(Math.max(Date.now(), new Date(current.updatedAt).getTime() + 1));
    const $set = { items: result.items, status: result.status, readyAt: result.readyAt, updatedAt: nextUpdatedAt };
    if (result.preparingAt !== undefined) $set.preparingAt = result.preparingAt;
    if (current.waveProgress?.length) $set.waveProgress = result.waveProgress;
    const order = await Order.findOneAndUpdate(
      { _id: orderId, restaurantId, updatedAt: current.updatedAt },
      { $set },
      { new: true, timestamps: false },
    );
    if (order) return { order, result, prevStatus: current.status };
  }
  throw new KdsTapError(409, 'updated_elsewhere', 'This order was just changed on another screen — try again');
}

async function afterWrite(req, restaurantId, { order, result, prevStatus }) {
  const io = req.app.get('io');
  if (order.status !== prevStatus) {
    await recordOrderAudit({ req, order, action: 'status_change', changes: [{ field: 'status', from: prevStatus, to: order.status }] });
  }
  if (result.becameReady && (order.source === 'swiggy' || order.source === 'zomato')) {
    try { await setDynoTargetStatus(order._id, 3); } catch (err) { console.error('[kds] dyno ready hook failed:', err.message); }
  }
  if (io) {
    const payload = await enrichOrderPayloadWithQueuePosition(order);
    emitToBoards(io, restaurantId, 'order:updated', payload);
    io.of('/customer').to(`order:${order._id}`).emit('order:updated', payload);
    if (result.becameReady) {
      io.to(`restaurant:${restaurantId}`).emit('order:ready', payload);
      if (order.sessionId) {
        io.of('/customer').to(`session:${order.sessionId}`).emit('order:ready_at_table', {
          orderNumber: order.orderNumber, tableNumber: order.tableNumber, status: 'ready',
        });
      }
    }
  }
  if (result.becameReady) {
    getOrderPushContext(order)
      .then((ctx) => sendPushForOrder(order._id, 'Order ready!', 'Your order is ready for pickup.', ctx))
      .catch((err) => console.error('[push]', err.message));
  }
}

function sendError(res, next, err) {
  if (err instanceof KdsTapError) return res.status(err.status).json({ error: err.message, code: err.code });
  return next(err);
}

export async function kdsDone(req, res, next) {
  try {
    const restaurantId = restaurantIdOf(req);
    const r = await loadGate(restaurantId);
    const { itemIndexes, station = null } = req.body || {};
    const stations = r.settings?.kitchen?.stations || [];
    const out = await tap(restaurantId, req.params.orderId, (o) => applyDone(o, { itemIndexes, station, stations }));
    await afterWrite(req, restaurantId, out);
    res.json(out.order);
  } catch (err) { sendError(res, next, err); }
}

export async function kdsUndo(req, res, next) {
  try {
    const restaurantId = restaurantIdOf(req);
    await loadGate(restaurantId);
    const { itemIndexes } = req.body || {};
    const out = await tap(restaurantId, req.params.orderId, (o) => applyUndo(o, { itemIndexes }));
    await afterWrite(req, restaurantId, out);
    res.json(out.order);
  } catch (err) { sendError(res, next, err); }
}

export async function kdsDoneMany(req, res, next) {
  try {
    const restaurantId = restaurantIdOf(req);
    const r = await loadGate(restaurantId);
    const { entries, station = null } = req.body || {};
    if (!Array.isArray(entries) || entries.length === 0 || entries.length > 100) {
      throw new KdsTapError(400, 'bad_items', 'entries: 1 to 100 { orderId, itemIndex }');
    }
    const byOrder = new Map();
    for (const e of entries) {
      const id = String(e?.orderId || '');
      if (!byOrder.has(id)) byOrder.set(id, []);
      byOrder.get(id).push(e?.itemIndex);
    }
    const stations = r.settings?.kitchen?.stations || [];
    const orders = [];
    const failed = [];
    for (const [orderId, itemIndexes] of byOrder) {
      try {
        const out = await tap(restaurantId, orderId, (o) => applyDone(o, { itemIndexes, station, stations }));
        await afterWrite(req, restaurantId, out);
        orders.push(out.order);
      } catch (err) {
        if (!(err instanceof KdsTapError)) throw err;
        failed.push({ orderId, error: err.message, code: err.code });
      }
    }
    res.json({ orders, failed });
  } catch (err) { sendError(res, next, err); }
}
