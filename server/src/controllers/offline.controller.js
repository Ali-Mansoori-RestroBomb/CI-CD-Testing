import crypto from 'node:crypto';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import NumberLease from '../models/NumberLease.js';
import DailyCounter from '../models/DailyCounter.js';
import OfflineOpAudit from '../models/OfflineOpAudit.js';
import { isTerminalOpError } from '../utils/offlineTerminal.js';
import { businessDayKey } from '../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { createManualOrder, settleCounterOrder, cancelOrder } from './order.controller.js';
import { markBillDone, transferSession } from './table.controller.js';

const MAX_LEASE_SIZE = 500;
/** Floor for an outlet with little or no history — still a comfortable day's cover. */
const MIN_LEASE_SIZE = 25;
/** Used when volume can't be read at all. Was the flat default for every outlet. */
const FALLBACK_LEASE_SIZE = 50;
/** Headroom over the busiest recent day, so one good day can't exhaust a lease. */
const LEASE_HEADROOM = 1.5;

/**
 * Size a lease to what the outlet actually sells in a day.
 *
 * Every lease permanently reserves its block: the numbers it holds are skipped by
 * live orders whether or not the device ever uses them. A flat 200 meant a cafe
 * doing eight orders a day jumped its customer-facing "Order #" from 15 to 216 the
 * moment a device armed offline mode — three stale leases had pushed one outlet's
 * ORD sequence to 669 against 99 real orders.
 *
 * So: the busiest single day in the last fortnight plus headroom. A device that
 * burns through its block can simply lease again.
 */
async function suggestLeaseSize(rObjId) {
  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const rows = await Order.aggregate([
    { $match: { restaurantId: rObjId, createdAt: { $gte: since } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, n: { $sum: 1 } } },
    { $sort: { n: -1 } },
    { $limit: 1 },
  ]);
  const busiest = rows[0]?.n;
  if (!busiest) return FALLBACK_LEASE_SIZE;
  return Math.min(MAX_LEASE_SIZE, Math.max(MIN_LEASE_SIZE, Math.ceil(busiest * LEASE_HEADROOM)));
}

/**
 * POST /restaurants/:rid/offline/leases
 * Reserve disjoint ranges of order / token / invoice numbers for one device so it
 * can mint GST-safe numbers offline. Order numbers are MAX-based (skip past active
 * leases); token + invoice use atomic $inc counters.
 */
export async function dispenseLeases(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const rObjId = new mongoose.Types.ObjectId(restaurantId);
    const deviceId = String(req.body?.deviceId || '').slice(0, 100);
    const restaurant = await Restaurant.findById(restaurantId).select('settings.timezone settings.businessDayStart').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const tz = restaurant.settings?.timezone || 'Asia/Kolkata';

    // An explicit size still wins; otherwise size the block to this outlet's volume.
    const requested = Math.floor(Number(req.body?.size));
    const size = Number.isFinite(requested) && requested > 0
      ? Math.min(requested, MAX_LEASE_SIZE)
      : await suggestLeaseSize(rObjId);

    // --- orderNumber range: max(existing order suffix, active lease end) + 1 ---
    const [orderMaxAgg, leaseMaxAgg] = await Promise.all([
      Order.aggregate([
        { $match: { restaurantId: rObjId, orderNumber: { $regex: /^ORD-\d+$/ } } },
        { $project: { num: { $toLong: { $arrayElemAt: [{ $split: ['$orderNumber', '-'] }, 1] } } } },
        { $group: { _id: null, max: { $max: '$num' } } },
      ]),
      NumberLease.aggregate([
        { $match: { restaurantId: rObjId, status: 'active', 'orderNumber.end': { $ne: null } } },
        { $group: { _id: null, max: { $max: '$orderNumber.end' } } },
      ]),
    ]);
    const orderStart = Math.max(orderMaxAgg[0]?.max ?? 0, leaseMaxAgg[0]?.max ?? 0) + 1;
    const orderNumberRange = { start: orderStart, end: orderStart + size - 1 };

    // --- tokenNumber range: atomic $inc on today's DailyCounter ---
    // Must use the SAME business-day key getNextToken uses. A plain calendar date
    // ignores businessDayStart, so a lease taken between midnight and the start of
    // the business day would reserve tokens on a different counter than live orders
    // draw from — and the two would hand out the same numbers.
    const todayStr = businessDayKey(new Date(), tz, businessDayOffsetMinutes(restaurant));
    const tokenDoc = await DailyCounter.findOneAndUpdate(
      { restaurantId, date: todayStr },
      { $inc: { counter: size } },
      { upsert: true, returnDocument: 'after' },
    );
    const tokenNumberRange = { start: tokenDoc.counter - size + 1, end: tokenDoc.counter };

    // --- invoiceNumber range: atomic $inc on Restaurant.lastInvoiceNumber (dine-in GST) ---
    const invDoc = await Restaurant.findByIdAndUpdate(
      restaurantId,
      { $inc: { lastInvoiceNumber: size } },
      { new: true },
    ).select('lastInvoiceNumber');
    const invEnd = invDoc.lastInvoiceNumber;
    const invoiceNumberRange = { start: invEnd - size + 1, end: invEnd };

    const leaseId = `lease_${crypto.randomUUID()}`;
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await NumberLease.create({
      restaurantId, leaseId, deviceId,
      orderNumber: orderNumberRange, tokenNumber: tokenNumberRange, invoiceNumber: invoiceNumberRange,
      expiresAt,
    });

    res.status(201).json({ leaseId, deviceId, size, orderNumberRange, tokenNumberRange, invoiceNumberRange, expiresAt });
  } catch (err) { next(err); }
}

/**
 * Invoke an existing controller with a synthetic req/res so replay reuses the real
 * write path (no parallel logic). Returns { code, body }.
 */
async function invokeController(controller, parentReq, restaurantId, body, extraParams = {}) {
  const io = parentReq.app?.get?.('io');
  const fakeReq = {
    user: parentReq.user,
    params: { restaurantId, ...extraParams },
    body,
    query: {},
    app: { get: (k) => (k === 'io' ? io : undefined) },
    _offlineReplay: true,
  };
  let captured = null;
  let thrown = null;
  const fakeRes = {
    _code: 200,
    status(c) { this._code = c; return this; },
    json(b) { captured = { code: this._code || 200, body: b }; return this; },
  };
  await controller(fakeReq, fakeRes, (e) => { thrown = e; });
  if (thrown) throw thrown;
  return captured || { code: 500, body: { error: 'no response' } };
}

async function dispatchOp(parentReq, restaurantId, op) {
  if (op.opType === 'create_order') {
    const body = {
      ...op.payload,
      _offline: {
        clientOpId: op.clientOpId,
        deviceId: op.deviceId,
        leaseId: op.leaseId,
        orderNumber: op.orderNumber,
        tokenNumber: op.tokenNumber,
        clientTs: op.clientTs,
      },
    };
    const { code, body: resBody } = await invokeController(createManualOrder, parentReq, restaurantId, body);
    if (code >= 400) throw new Error(resBody?.error || `create failed (${code})`);
    return { refId: resBody._id, orderNumber: resBody.orderNumber };
  }

  // settle / cancel target an order that may still be an offline create (tmp-<createClientOpId>).
  if (op.opType === 'settle' || op.opType === 'cancel') {
    const ref = op.targetOrderId;
    let target = null;
    if (ref && String(ref).startsWith('tmp-')) {
      target = await Order.findOne({ restaurantId, 'offline.clientOpId': String(ref).slice(4) }).select('_id orderNumber').lean();
    } else if (ref) {
      target = await Order.findOne({ restaurantId, _id: ref }).select('_id orderNumber').lean();
    }
    if (!target) throw new Error(`${op.opType}: target order not found`);
    const controller = op.opType === 'settle' ? settleCounterOrder : cancelOrder;
    const { code, body: resBody } = await invokeController(controller, parentReq, restaurantId, op.payload || {}, { orderId: String(target._id) });
    if (code >= 400) throw new Error(resBody?.error || `${op.opType} failed (${code})`);
    return { refId: target._id, orderNumber: target.orderNumber };
  }

  // dine-in session settle → markBillDone (keyed by tableId; session was created by the
  // replayed create_order rounds earlier in the batch). Uses the device's leased invoice #.
  if (op.opType === 'bill_done') {
    if (!op.tableId) throw new Error('bill_done: missing tableId');
    const body = { ...(op.payload || {}), _offline: { invoiceNumber: op.invoiceNumber } };
    const { code, body: resBody } = await invokeController(markBillDone, parentReq, restaurantId, body, { tableId: String(op.tableId) });
    if (code >= 400) throw new Error(resBody?.error || `bill_done failed (${code})`);
    return { refId: resBody?.session?._id || null, orderNumber: null };
  }

  // move an open session to another table (no numbers; naturally idempotent).
  if (op.opType === 'transfer_session') {
    if (!op.tableId || !op.targetTableId) throw new Error('transfer_session: missing table ids');
    const { code, body: resBody } = await invokeController(transferSession, parentReq, restaurantId, { targetTableId: String(op.targetTableId) }, { tableId: String(op.tableId) });
    if (code >= 400) throw new Error(resBody?.error || `transfer_session failed (${code})`);
    return { refId: resBody?.session?._id || null, orderNumber: null };
  }

  throw new Error(`unsupported opType: ${op.opType}`);
}

/**
 * POST /restaurants/:rid/offline/replay  { ops: [...] }
 * Idempotent op-log replay. Dedupes by (restaurantId, clientOpId) via OfflineOpAudit
 * and the Order offline.clientOpId unique index; dispatches each op to the existing
 * controller. Safe to retry indefinitely.
 */
export async function replayOps(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const ops = Array.isArray(req.body?.ops) ? req.body.ops : [];
    const results = [];
    for (const op of ops) {
      const clientOpId = op?.clientOpId;
      if (!clientOpId || !op?.opType) {
        results.push({ clientOpId: clientOpId || null, status: 'error', error: 'missing clientOpId/opType' });
        continue;
      }
      const prior = await OfflineOpAudit.findOne({ restaurantId, clientOpId }).lean();
      if (prior) {
        results.push({
          clientOpId,
          status: prior.status === 'applied' ? 'duplicate' : 'failed',
          serverId: prior.resultRefId || null,
          orderNumber: prior.resultOrderNumber || null,
          error: prior.error || undefined,
        });
        continue;
      }
      try {
        const out = await dispatchOp(req, restaurantId, op);
        await OfflineOpAudit.create({
          restaurantId, clientOpId, opType: op.opType, status: 'applied',
          resultRefId: out.refId, resultOrderNumber: out.orderNumber, clientTs: op.clientTs,
        });
        results.push({ clientOpId, status: 'applied', serverId: out.refId, orderNumber: out.orderNumber });
      } catch (err) {
        // Partial-apply guard: if the order already exists by clientOpId, it's a duplicate.
        const existing = await Order.findOne({ restaurantId, 'offline.clientOpId': clientOpId })
          .select('_id orderNumber').lean();
        if (existing) {
          await OfflineOpAudit.updateOne(
            { restaurantId, clientOpId },
            { $setOnInsert: { opType: op.opType, status: 'applied', resultRefId: existing._id, resultOrderNumber: existing.orderNumber, clientTs: op.clientTs } },
            { upsert: true },
          ).catch(() => {});
          results.push({ clientOpId, status: 'duplicate', serverId: existing._id, orderNumber: existing.orderNumber });
        } else {
          // Tell the client whether retrying is pointless. Without this every
          // failure is retried for ever, and a queued op keeps overriding the
          // spot map long after it can possibly apply.
          const terminal = isTerminalOpError(err);
          const message = String(err?.message || err);
          await OfflineOpAudit.create({
            restaurantId, clientOpId, opType: op.opType, status: 'failed',
            error: message, terminal, tableId: op.tableId || null, clientTs: op.clientTs,
          }).catch(() => {});
          results.push({ clientOpId, status: 'failed', error: message, terminal });
        }
      }
    }
    res.json({ results });
  } catch (err) { next(err); }
}
