/**
 * Dyno aggregator webhook controllers (Phase 1 rewrite, 2026-05-02 spec).
 * Contract source: github.com/dynoapis/dams Java reference.
 *
 * Auth: token-in-path via verifyDynoToken middleware. After middleware,
 * `req.restaurant` is set to the looked-up Restaurant doc.
 *
 * Convention: handlers always 200 on parse-success; per-row failures
 * become AggregatorAlert rows. Never reject the batch.
 */

import Order from '../models/Order.js';
import AggregatorAlert from '../models/AggregatorAlert.js';
import DynoOrderHistory from '../models/DynoOrderHistory.js';
import DynoStockChange from '../models/DynoStockChange.js';
import DynoCatalog from '../models/DynoCatalog.js';
import Restaurant from '../models/Restaurant.js';
import * as swiggyAdapter from '../adapters/swiggyAdapter.js';
import * as zomatoAdapter from '../adapters/zomatoAdapter.js';
import { resolveAggregatorItems } from '../services/v2/aggregatorItems.js';
import { routeOrderDeduction, routeOrderRestore } from '../services/v2/stockRouter.js';
import { withWholeOrderRestoreClaim } from '../services/v2/orderStockClaim.js';
import { emitToBoards } from '../sockets/rooms.js';

export function healthcheck(req, res) {
  res.json({ status: 200, message: 'Server is up and running' });
}

/** How long one unmapped dish stays "already reported". Matches the shape of the
 *  stale-pending cron's de-dup, one window up: mapping a dish is a once-a-day
 *  desk job, not a once-an-hour one. */
const UNMAPPED_DEDUP_MS = 24 * 60 * 60 * 1000;

/**
 * Tell the operator about aggregator lines that resolved to no menu item.
 *
 * Deliberately keyed on the DISH, not the order. `listAlerts` returns one page
 * of 100 newest-first with no TTL, and this fires for every line of every order
 * — including at outlets with no inventory at all, since resolution never
 * consults recipes. Three orders of the same three ghost dishes wrote nine
 * alerts, and a day of Swiggy traffic buried every `parse_failed` and
 * `sync_failed` under them. One alert per unmapped dish per day matches the one
 * action the operator can take (map that dish); a roll-up per order would not,
 * because it would still be one new alert per order all day.
 */
async function recordUnmappedItems(unmapped, restaurantId, orderId, vendor) {
  const since = new Date(Date.now() - UNMAPPED_DEDUP_MS);
  const seen = new Set();
  for (const u of unmapped) {
    // Set holds null fine, and an external id is always a String, so the two
    // key spaces cannot collide.
    const key = u.externalItemId == null ? null : String(u.externalItemId);
    if (seen.has(key)) continue; // same dish twice on one bill is still one dish
    seen.add(key);
    try {
      const recent = await AggregatorAlert.findOne({
        restaurantId,
        type: 'unmapped_item',
        'payload.externalItemId': u.externalItemId ?? null,
        createdAt: { $gte: since },
      }).select('_id').lean();
      if (recent) continue;

      // AggregatorAlert has exactly restaurantId · orderId · type · payload ·
      // dismissedAt — no `vendor` and no `message`. Mongoose is strict by
      // default, so anything descriptive placed outside `payload` would be
      // dropped without an error and the operator would see a bare
      // `unmapped_item` naming nothing.
      await AggregatorAlert.create({
        restaurantId,
        orderId,
        type: 'unmapped_item',
        payload: {
          vendor,
          externalItemId: u.externalItemId,
          name: u.name,
          reason: 'not mapped to a menu item, so its stock was not deducted',
        },
      });
    } catch (err) {
      console.error('[aggregator] unmapped_item alert failed:', err.message);
    }
  }
}

export async function receiveOrders(req, res) {
  const restaurant = req.restaurant;
  const restaurantId = restaurant._id;
  const orders = Array.isArray(req.body?.orders) ? req.body.orders : [];
  const autoAccept = restaurant.settings?.aggregator?.autoAccept === true;
  const results = [];

  for (const incoming of orders) {
    const { vendor, orderId, resId, status, data } = incoming || {};
    if (!orderId) {
      results.push({ status: 400, orderId: orderId || 'null', message: 'Order No. should not be null!' });
      continue;
    }
    const vendorLower = String(vendor || '').toLowerCase();
    if (vendorLower !== 'swiggy' && vendorLower !== 'zomato') {
      results.push({ status: 400, orderId, message: `unknown vendor "${vendor}"` });
      continue;
    }

    try {
      // Dedupe — check if Order already exists for this restaurant + externalOrderId
      const existing = await Order.findOne({ restaurantId, externalOrderId: orderId });
      if (existing) {
        existing.externalRawPayload = data;
        await existing.save();
        results.push({ status: 200, orderId, message: `Order No. ${orderId} Updated Successfully` });
        continue;
      }

      // Parse vendor-specific blob via adapter
      let normalized;
      try {
        const adapter = vendorLower === 'swiggy' ? swiggyAdapter : zomatoAdapter;
        normalized = adapter.parseWebhook(data);
      } catch (err) {
        await AggregatorAlert.create({
          restaurantId, type: 'parse_failed',
          payload: { orderId, vendor: vendorLower, error: err.message },
        }).catch(() => {});
        results.push({ status: 400, orderId, message: `parse failed: ${err.message}` });
        continue;
      }

      const initialStatus = autoAccept ? 'received' : 'pending_approval';
      const initialDynoCode = autoAccept ? 1 : 0;

      // Map adapter items → Order.items shape
      const rawItems = (normalized.items || []).map((it) => ({
        name: it.name,
        quantity: it.quantity,
        price: it.priceEach,
        externalItemId: it.externalItemId,
      }));

      // Resolve BEFORE the order is written, so the stored line carries the
      // menuItemId it resolved to. Aggregator lines arrive with an
      // externalItemId and nothing else, and every order-lifecycle path —
      // cancelOrder, the drawer's Reject, room-service reject — hands raw
      // `order.items` to the stock router. With no menuItemId on the line those
      // paths restore nothing, which is not an edge case: orders land as
      // `pending_approval` unless the outlet opted into autoAccept (default
      // off), and the drawer offers Approve/Reject on any pending_approval
      // order. Persisting the id is also what `aggregatorSync.ingestOne` has
      // always done, and it merges these lines into the `topItems` rows they
      // already appear in as `{ menuItemId: null, name }` rather than
      // introducing them anywhere new.
      let resolution = null;
      try {
        resolution = await resolveAggregatorItems(rawItems, restaurantId, vendorLower);
      } catch (err) {
        // Resolution failing is not the order failing. Store the raw lines.
        console.error('[aggregator] item resolution failed:', err.message);
      }
      const menuItemIdByExternal = new Map(
        (resolution?.items || []).map((i) => [String(i.externalItemId), i.menuItemId]),
      );
      const orderItems = rawItems.map((it) => {
        const menuItemId = it.externalItemId ? menuItemIdByExternal.get(String(it.externalItemId)) : null;
        return menuItemId ? { ...it, menuItemId } : it;
      });

      const newOrder = await Order.create({
        restaurantId,
        source: vendorLower,
        externalOrderId: orderId,
        externalVendor: vendorLower,
        externalRawPayload: data,
        status: initialStatus,
        dynoStatusCode: initialDynoCode,
        dynoStatusUpdatedAt: autoAccept ? new Date() : undefined,
        customerName: normalized.customerName || 'Aggregator order',
        customerPhone: normalized.customerPhone,
        items: orderItems,
        subtotal: normalized.subtotal || 0,
        deliveryCharge: normalized.deliveryCharge || 0,
        total: normalized.total || 0,
        delivery: normalized.deliveryAddress ? { address: normalized.deliveryAddress } : undefined,
        orderType: 'delivery',
      });

      // The unmapped alerts are written FIRST and in their own try. They used to
      // sit after the deduction inside one shared try, so a deduction that threw
      // took the operator's only record of the ghost line with it — 0 alerts for
      // an order that deducted 0. The alert is the record; it must not depend on
      // the thing it is recording the failure of.
      await recordUnmappedItems(resolution?.unmapped || [], restaurantId, newOrder._id, vendorLower);

      // Aggregator sales have never reached inventory: these lines carry an
      // externalItemId and no menuItemId, so every deduction path keyed off a
      // field that was not there. Deduct through the same router every other
      // channel uses. No `partial` — this is a WHOLE bill, so the once-per-bill
      // scopes fire exactly once, as they do for a punch.
      try {
        const resolvedItems = resolution?.items || [];
        if (resolvedItems.length) {
          await routeOrderDeduction(
            { _id: newOrder._id, orderType: 'delivery', items: resolvedItems },
            restaurantId,
            { referenceType: 'order' },
          );
          // Only now is there something to give back. A rejection reads this
          // marker before restoring, so a deduction that never happened cannot
          // be "restored" into stock the outlet does not have.
          await Order.updateOne({ _id: newOrder._id }, { $set: { stockAppliedAt: new Date() } });
        }
      } catch (err) {
        // Never fail the webhook over stock — the aggregator would retry the
        // order and we would duplicate it. applyOrderStock writes a
        // stock_apply_failed InventoryAlert before it rethrows, so the durable
        // record exists by the time we get here.
        console.error('[aggregator] stock deduction failed:', err.message);
      }

      // Emit socket event for ring (manual-accept path).
      //
      // Through emitToBoards so a paired kitchen screen hears it too. This is
      // the only signal the board gets for an aggregator ticket: the order is
      // created `pending_approval`, which the board's fetch filter excludes, so
      // without this the ticket never appears and never rings on the TV.
      // Delivery to `restaurant:${rid}` is unchanged for every staff dashboard.
      if (!autoAccept) {
        const io = req.app.get('io');
        emitToBoards(io, restaurantId, 'order:new_aggregator', newOrder.toObject());
      }

      results.push({ status: 200, orderId, message: `Order No. ${orderId} Inserted Successfully` });
    } catch (err) {
      console.error('[dyno-webhook] receiveOrders row failed:', err.message);
      await AggregatorAlert.create({
        restaurantId, type: 'parse_failed',
        payload: { orderId, vendor: vendorLower, error: err.message, raw: data },
      }).catch(() => {});
      results.push({ status: 500, orderId, message: `Failed: ${err.message}` });
    }
  }

  res.json(results);
}

/**
 * GET /:restaurantId/orders/status — Dyno's app polls this endpoint
 * to fetch pending operator actions (accept, ready, reject).
 *
 * Returns only orders with dynoStatusCode ∈ {1, 3, 5}:
 *   1 = please-accept (new aggregator order awaiting manual approval)
 *   3 = please-ready (operator approved, ready to send back to Dyno)
 *   5 = please-reject (operator decided to reject)
 *
 * Filters out stale entries (older than 24h).
 */
export async function pollOrderActions(req, res) {
  const restaurantId = req.restaurant._id;
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const orders = await Order.find({
    restaurantId,
    dynoStatusCode: { $in: [1, 3, 5] },
    dynoStatusUpdatedAt: { $gte: cutoff },
  })
    .select('externalOrderId externalRawPayload dynoStatusCode')
    .lean();

  const list = orders.map((o) => ({
    orderId: o.externalOrderId,
    resId: o.externalRawPayload?.resId || o.externalRawPayload?.restaurant_id || '',
    status: o.dynoStatusCode,
  }));

  res.json({
    orderHistory: req.restaurant.integrations?.dyno?.requestOrderHistory === true,
    orders: list,
  });
}
/**
 * POST /orders/:orderId/status — Dyno's app reports back after acting on a polling action.
 *
 * Validates state-machine transitions: 1→2, 3→4, 5→6. Illegal transitions
 * trigger AggregatorAlert(sync_failed). Unknown orders are silently ignored (forgiving).
 *
 * Valid transitions:
 *   1 (please-accept) → 2 (accepted) → status='received'
 *   3 (please-ready) → 4 (ready) → status='ready'
 *   5 (please-reject) → 6 (rejected) → status='cancelled'
 */
const VALID_TRANSITIONS = { 1: 2, 3: 4, 5: 6 };

export async function reportOrderStatus(req, res) {
  const restaurantId = req.restaurant._id;
  const { orderId } = req.params;
  const { statusCode, statusResponse } = req.body || {};

  const order = await Order.findOne({ restaurantId, externalOrderId: orderId });
  if (!order) {
    return res.json({ status: statusCode, message: `Order ${orderId} not found locally; ignored` });
  }

  // Idempotency: Dyno's at-least-once delivery may re-send the same status code.
  // Treat re-sends as no-op (don't re-update, don't alert).
  if (statusCode === order.dynoStatusCode) {
    return res.json({ status: statusCode, message: `Already at status ${statusCode}; no-op` });
  }

  const expectedNext = VALID_TRANSITIONS[order.dynoStatusCode];
  if (expectedNext !== statusCode) {
    await AggregatorAlert.create({
      restaurantId,
      type: 'sync_failed',
      payload: { orderId, fromCode: order.dynoStatusCode, gotCode: statusCode },
    }).catch(() => {});
    order.dynoStatusResponse = statusResponse;
    order.dynoStatusUpdatedAt = new Date();
    await order.save();
    return res.json({ status: statusCode, message: `unexpected transition; logged` });
  }

  order.dynoStatusCode = statusCode;
  order.dynoStatusResponse = statusResponse;
  order.dynoStatusUpdatedAt = new Date();

  if (statusCode === 2) order.status = 'received';
  else if (statusCode === 4) {
    order.status = 'ready';
    order.readyAt = new Date();
  } else if (statusCode === 6) {
    order.status = 'cancelled';
    // A rejection has to unwind the deduction made when the order arrived, or
    // aggregator stock only ever falls. This is NOT cancelOrder — that handler
    // is never reached on this path, so none of the order-lifecycle restore
    // wiring applies here. The lines now carry the menuItemId they resolved to
    // at arrival, so this is an ordinary whole-order restore; re-resolving here
    // is neither needed nor safe (it would spread hydrated subdocuments).
    //
    // Claimed, because this is not the only way this bill can die: the drawer's
    // Reject restores it, a status PATCH to `cancelled` is still accepted on the
    // rejected order and parks dynoStatusCode = 5, and then Dyno reports 6 here.
    // Unclaimed, a carry bag went 100 → 99 → 100 → 101. The claim is released
    // again if the restore throws, so a transient failure does not spend the one
    // restore this bill is owed.
    //
    // The whole order goes in, unmapped lines and all. An unmapped line carries
    // no menuItemId, so it was never deducted and there is nothing to give back
    // — and `restoreOrderStock` no longer reads that as a failure, on this path
    // or on the drawer's Reject or an ordinary cancel. The gap itself is already
    // reported, once per dish per day, as an `unmapped_item` AggregatorAlert.
    try {
      await withWholeOrderRestoreClaim(order, () =>
        routeOrderRestore(order, restaurantId, { referenceType: 'order_cancel' }));
    } catch (err) {
      console.error('[aggregator] stock restore on reject failed:', err.message);
    }
  }

  await order.save();

  const io = req.app.get('io');
  emitToBoards(io, restaurantId, 'order:updated', order.toObject());

  res.json({ status: statusCode, message: `Updated the status to ${statusCode} for order Id ${orderId}` });
}
// ── Task 8 — POST /:restaurantId/orders/history ─────────────────────────────

export async function receiveOrderHistory(req, res) {
  const restaurantId = req.restaurant._id;
  const { statusResponse } = req.body || {};

  if (statusResponse) {
    await DynoOrderHistory.findOneAndUpdate(
      { restaurantId },
      { restaurantId, payload: statusResponse, fetchedAt: new Date() },
      { upsert: true, new: true }
    );
  }

  await Restaurant.updateOne(
    { _id: restaurantId },
    { $set: { 'integrations.dyno.requestOrderHistory': false } }
  );

  res.json({ status: 200, message: 'Order History Status Updated Successfully' });
}
// ── Task 9 — GET /:restaurantId/items ────────────────────────────────────────

export async function pollItemActions(req, res) {
  const restaurantId = req.restaurant._id;
  const rows = await DynoStockChange.find({ restaurantId, isProcessed: false }).lean();

  const items = [];
  const categories = [];
  for (const row of rows) {
    const entry = { id: row.entityId, aggregator: row.vendor, stockStatus: row.stockStatus };
    if (row.entityType === 'category') categories.push(entry);
    else items.push(entry);
  }

  res.json({
    restaurantId: String(restaurantId),
    getAllItems: req.restaurant.integrations?.dyno?.requestAllItems === true,
    categories,
    items,
  });
}
// ── Task 10 — POST /:restaurantId/items ──────────────────────────────────────

export async function receiveCatalog(req, res) {
  const restaurantId = req.restaurant._id;
  const body = req.body || {};
  const vendor = ['swiggy', 'zomato'].includes(String(body.aggregator || '').toLowerCase())
    ? String(body.aggregator).toLowerCase()
    : 'swiggy';

  await DynoCatalog.findOneAndUpdate(
    { restaurantId, vendor },
    { restaurantId, vendor, payload: body, fetchedAt: new Date() },
    { upsert: true, new: true }
  );

  await Restaurant.updateOne(
    { _id: restaurantId },
    { $set: { 'integrations.dyno.requestAllItems': false } }
  );

  res.json({ status: 200, message: 'Request is Successful' });
}
// ── Task 11 — POST /:restaurantId/items/status + categories/status ───────────

async function _markEntityProcessed(req, res, entityType) {
  const restaurantId = req.restaurant._id;
  const { aggregator, entityId, isProcessed, statusResponse, stockStatus } = req.body || {};
  const vendor = String(aggregator || '').toLowerCase();
  if (!entityId || !['swiggy', 'zomato'].includes(vendor)) {
    return res.status(400).json({ status: 400, message: 'aggregator + entityId required' });
  }

  const update = { isProcessed: !!isProcessed, statusResponse, stockStatus };
  if (isProcessed) update.processedAt = new Date();

  await DynoStockChange.findOneAndUpdate(
    { restaurantId, vendor, entityType, entityId },
    { $set: update },
    { new: true }
  );

  const failed =
    statusResponse &&
    typeof statusResponse === 'object' &&
    (statusResponse.error || statusResponse.success === false);
  if (failed) {
    await AggregatorAlert.create({
      restaurantId, type: 'sync_failed',
      payload: { entityType, entityId, vendor, statusResponse },
    }).catch(() => {});
  }

  res.json({ status: 200, message: `Stock for ID ${entityId} Updated Successfully` });
}

export async function reportItemStatus(req, res) { return _markEntityProcessed(req, res, 'item'); }
export async function reportCategoryStatus(req, res) { return _markEntityProcessed(req, res, 'category'); }
// ── Task 12 — POST /errors ───────────────────────────────────────────────────

export async function receiveError(req, res) {
  const restaurantId = req.restaurant._id;
  const { accessToken, errorMessage, resId } = req.body || {};
  await AggregatorAlert.create({
    restaurantId, type: 'dyno_error',
    payload: { errorMessage, resId, accessTokenInfo: accessToken ? '[present]' : '[absent]' },
  }).catch((err) => console.error('[dyno-error] alert create failed:', err.message));
  res.json({ status: true, message: 'Inserted Successfully!' });
}
