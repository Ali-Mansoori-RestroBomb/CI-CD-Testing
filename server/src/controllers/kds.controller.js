import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { applyDone, applyUndo, KdsTapError } from '../services/kds/kdsDone.js';
import { isUnifiedKds } from '../services/kds/kdsBoard.js';
import { enrichOrderPayloadWithQueuePosition } from '../services/queuePosition.service.js';
import { emitToBoards } from '../sockets/rooms.js';
import { recordOrderAudit } from '../services/orderAudit.service.js';
import { setDynoTargetStatus } from '../services/dynoStatusTransition.service.js';
import { computePreparingEta, sendStatusTransitionAlerts } from '../services/orderStatusEffects.js';
import MenuItem from '../models/MenuItem.js';
import { buildKdsPlan } from '../services/kitchen/kdsPlan.js';
import prepStats from '../services/kitchen/prepStats.instance.js';
import { predictReadyAt, DEFAULT_ITEM_PREP_SEC } from '../services/kitchen/predictEta.js';
import { etaConfidence } from '../services/kitchen/prepMath.js';
import { computeCookNext } from '../services/kitchen/cookNext.js';
import { computeAlerts } from '../services/kitchen/alerts.js';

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

/**
 * `rail` mirrors what the board shows: course rules apply only while the
 * store's rail is on. An order still carrying `waveProgress` after the owner
 * switched the rail off mid-service is a plain ticket on the board, so the tap
 * rules must treat it as one too — otherwise its later-course lines could
 * never be tapped and the order would be stranded.
 */
async function loadGate(restaurantId) {
  const r = await Restaurant.findById(restaurantId).select('flags.unifiedKds settings.kitchen.stations settings.kitchen.railModeEnabled').lean();
  if (!isUnifiedKds(r)) throw new KdsTapError(404, 'unified_kds_off', 'The unified kitchen board is not on for this store');
  return { ...r, rail: r.settings?.kitchen?.railModeEnabled === true };
}

/**
 * Read → apply → conditional write, retried on conflict.
 *
 * The filter pins BOTH `updatedAt` and `__v` to the values we just read, so a
 * write only lands if nobody else moved the order in between — and we bump
 * `__v` ourselves (`$inc`), because a plain `findOneAndUpdate` never touches
 * it. That second filter matters for a writer this tap never races on
 * `updatedAt`: several services (`orderRound.service.js`, `orderReconcile
 * .service.js`, `order.controller.js`'s reconcile/dispatch/move-to-table
 * paths, `table.controller.js`'s bill/merge paths) load an Order as a
 * Mongoose DOCUMENT, mutate `items` via `markModified('items')`, and `.save()`
 * it later — and Mongoose's own optimistic-concurrency save ALSO filters on
 * `__v`. If we never bump it, a writer that loaded the order before this tap
 * can still `.save()` successfully after the tap returns 200, overwriting
 * `items` (including the tick this tap just wrote) with its own stale copy.
 * Bumping `__v` here makes that stale `.save()` throw Mongoose's own
 * `VersionError` instead of silently winning.
 *
 * `$set.updatedAt` is forced strictly later than both `Date.now()` and the
 * read `updatedAt` (mongoose timestamps disabled for this one write) — two
 * taps landing in the same millisecond must not produce an identical
 * `updatedAt` a later stale write could still match.
 *
 * When this tap is the order's FIRST `received → preparing` transition, the
 * ETA is computed and included in the SAME `$set` as the status flip, so it
 * is persisted (not merely emitted) and cannot race a concurrent tap for the
 * write that actually lands.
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
    if (current.status === 'received' && result.status === 'preparing') {
      const newEta = await computePreparingEta(restaurantId, current.items);
      if (newEta !== undefined) $set.estimatedTime = newEta;
    }
    const order = await Order.findOneAndUpdate(
      { _id: orderId, restaurantId, updatedAt: current.updatedAt, __v: current.__v },
      { $set, $inc: { __v: 1 } },
      { new: true, timestamps: false },
    );
    if (order) return { order, result, prevStatus: current.status };
  }
  throw new KdsTapError(409, 'updated_elsewhere', 'This order was just changed on another screen — try again');
}

/**
 * Post-commit side effects for a landed tap: audit row, Dyno ready hook,
 * socket emits, and the shared preparing/ready push + WhatsApp alerts
 * (`orderStatusEffects.js` — same copy `updateOrderStatus` sends, so the two
 * paths cannot drift). The write already committed by the time this runs, so
 * NOTHING here may turn a successful tap into an error response (fix round 1
 * item 6) — every failure is caught and logged, never rethrown. For
 * `kdsDoneMany` this also means one order's broken side effect can never
 * abort the rest of the batch.
 */
async function afterWrite(req, restaurantId, { order, result, prevStatus }) {
  try {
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
    // Only on the actual transition — not on every later partial tick of an
    // order that is already 'preparing', and not on a tap that merely leaves
    // an order 'ready' (undo's counterpart never re-fires this: applyUndo
    // only ever LEAVES 'ready', never enters it).
    const justBecamePreparing = prevStatus === 'received' && order.status === 'preparing';
    if (justBecamePreparing || result.becameReady) {
      sendStatusTransitionAlerts(restaurantId, order)
        .catch((err) => console.error('[kds] status transition alerts failed for', order._id?.toString(), '—', err.message));
    }
  } catch (err) {
    console.error('[kds] afterWrite failed for', order?._id?.toString(), '—', err.message);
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
    const out = await tap(restaurantId, req.params.orderId, (o) => applyDone(o, { itemIndexes, station, stations, rail: r.rail }));
    await afterWrite(req, restaurantId, out);
    // Fix round 1 item 4: the client used to recompute "what did this tap touch"
    // itself from the pre-tap order, blind to the station filter, the rail course
    // filter and any staleness — then offered Undo for that guess. The server
    // already knows exactly what landed (`applyDone`'s `touched`: the in-scope
    // lines that were NOT done before this tap — a line already ticked by an
    // earlier tap or another screen is excluded); hand it back verbatim so Undo
    // can never wipe a tick this tap did not make.
    res.json({ ...out.order.toObject(), kdsTouched: out.result.touched });
  } catch (err) { sendError(res, next, err); }
}

export async function kdsUndo(req, res, next) {
  try {
    const restaurantId = restaurantIdOf(req);
    const r = await loadGate(restaurantId);
    const { itemIndexes } = req.body || {};
    const out = await tap(restaurantId, req.params.orderId, (o) => applyUndo(o, { itemIndexes, rail: r.rail }));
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
        const out = await tap(restaurantId, orderId, (o) => applyDone(o, { itemIndexes, station, stations, rail: r.rail }));
        await afterWrite(req, restaurantId, out);
        orders.push({ ...out.order.toObject(), kdsTouched: out.result.touched });
      } catch (err) {
        if (!(err instanceof KdsTapError)) throw err;
        failed.push({ orderId, error: err.message, code: err.code });
      }
    }
    res.json({ orders, failed });
  } catch (err) { sendError(res, next, err); }
}

const ACTIVE_STATUSES = ['received', 'preparing', 'ready', 'out_for_delivery'];

/** GET /restaurants/:restaurantId/kds/plan — the Normal-mode board snapshot. */
export async function getKdsPlan(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (String(req.user?.restaurantId) !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const [orders, restaurant] = await Promise.all([
      // "Skip KOT" punches never reach the kitchen (#313) — same rule as listOrders view=kitchen.
      Order.find({ restaurantId, status: { $in: ACTIVE_STATUSES }, kotSkipped: { $ne: true } })
        .sort({ createdAt: 1 })
        .limit(200)
        .lean(),
      Restaurant.findById(restaurantId)
        .select('segment settings.kds settings.deliveryEnabled settings.takeawayEnabled settings.roomServiceEnabled')
        .lean(),
    ]);
    let predictedReadyById = {};
    let cookNextById = {};
    let alerts = [];
    if (restaurant?.settings?.kds?.mode === 'smart') {
      const now = Date.now();
      // Per-item seed from menu prep times (minutes -> seconds), default 600s.
      const menuRows = await MenuItem.find({ restaurantId }).select('prepTime').lean();
      const seedMap = new Map(menuRows.map((m) => [String(m._id), (m.prepTime != null ? m.prepTime : 10) * 60]));
      const seedSecFor = (id) => seedMap.get(String(id)) ?? DEFAULT_ITEM_PREP_SEC;
      const prepSecFor = await prepStats.getPrepSecMap(restaurantId, seedSecFor);
      const sampleCountFor = await prepStats.getSampleCounts(restaurantId);
      // Queue position by created time among the active set.
      const sorted = [...orders].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      sorted.forEach((order, idx) => {
        const readyAtMs = predictReadyAt({ order, prepSecFor, queueAhead: idx, concurrency: restaurant?.settings?.kds?.prepConcurrency, now });
        const minSamples = (order.items || [])
          .filter((it) => it.menuItemId != null)
          .reduce((min, it) => Math.min(min, sampleCountFor(it.menuItemId)), Infinity);
        predictedReadyById[String(order._id)] = {
          readyAtMs,
          confidence: etaConfidence(Number.isFinite(minSamples) ? minSamples : 0),
        };
      });
      cookNextById = computeCookNext(orders, { predictedReadyById, now }).byOrderId;
      alerts = computeAlerts(orders, { predictedReadyById, now, thresholds: restaurant?.settings?.kds?.alertThresholds });
    }
    const plan = buildKdsPlan({ orders, restaurant: restaurant || {}, now: Date.now(), predictedReadyById, cookNextById, alerts });
    res.json(plan);
  } catch (err) {
    next(err);
  }
}
