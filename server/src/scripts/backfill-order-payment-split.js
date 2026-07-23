import mongoose from 'mongoose';
import TableSession from '../models/TableSession.js';
import Order from '../models/Order.js';
import { orderRawSubtotal, allocateByWeight } from '../services/sessionBill.service.js';

/**
 * One-time backfill of `Order.payment.split` for HISTORICAL session-settled split bills.
 *
 * Split bills settled before the split-payment-reporting fix stored their tender
 * breakdown only on `TableSession.payment.split`; each session order kept
 * `paymentMethod: 'manual'` and NO `payment.split`, so the order drawer showed
 * "Manual" and every money report folded the whole bill into cash. This copies the
 * session split down onto its orders — proportionally allocated by each order's raw
 * subtotal (largest-remainder → parts sum exactly to each method's total) — exactly
 * as the live settle path (`table.controller.js`) now does.
 *
 * Scope: only SESSION-settled splits. Counter / Fast-POS split orders already stored
 * `payment.split` at settle time and are left untouched.
 *
 * Idempotent: an order that already has a >1-row `payment.split` is skipped, so the
 * script is safe to re-run. It only ADDS the display/reporting `payment.split` field —
 * it never changes order status, totals, or `paymentMethod`.
 *
 * Safety: not safe for concurrent execution — run once, from a single process.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.dryRun=false]         report what would change, write nothing
 * @param {string}  [opts.restaurantId]         limit to one restaurant
 * @returns {Promise<{ sessionsScanned:number, sessionsBackfilled:number, ordersBackfilled:number, sessionsSkipped:number }>}
 */
export async function runBackfill({ dryRun = false, restaurantId } = {}) {
  const sessionFilter = {
    'payment.status': 'paid',
    // A genuine split has 2+ tender rows. Mongo: array whose 2nd element exists.
    'payment.split.1': { $exists: true },
  };
  if (restaurantId) sessionFilter.restaurantId = new mongoose.Types.ObjectId(String(restaurantId));

  let sessionsScanned = 0;
  let sessionsBackfilled = 0;
  let ordersBackfilled = 0;
  let sessionsSkipped = 0;

  const cursor = TableSession.find(sessionFilter).select('_id restaurantId payment.split').lean().cursor();

  for await (const session of cursor) {
    sessionsScanned += 1;
    const splits = (session.payment?.split || []).filter(
      (r) => r && ['cash', 'upi', 'card', 'online', 'manual'].includes(r.method) && Number(r.amount) > 0,
    );
    if (splits.length < 2) { sessionsSkipped += 1; continue; }

    // Non-cancelled orders of this session that DON'T already carry a real split.
    const orders = await Order.find({
      restaurantId: session.restaurantId,
      sessionId: session._id,
      status: { $ne: 'cancelled' },
    }).select('_id items payment.split').lean();

    const needsSplit = orders.filter((o) => {
      const rows = Array.isArray(o.payment?.split) ? o.payment.split.filter((r) => r && Number(r.amount) > 0) : [];
      return rows.length < 2; // already-split orders are left alone
    });
    if (needsSplit.length === 0) { sessionsSkipped += 1; continue; }

    const weights = needsSplit.map((o) => orderRawSubtotal(o));
    if (weights.reduce((s, w) => s + w, 0) <= 0) {
      // Degenerate (all lines voided) — no sensible allocation. Skip and log.
      sessionsSkipped += 1;
      continue;
    }
    const perMethodParts = splits.map((s) => allocateByWeight(weights, s.amount));

    const ops = [];
    needsSplit.forEach((o, i) => {
      const orderSplit = splits
        .map((s, si) => ({ method: s.method, amount: perMethodParts[si][i] }))
        .filter((r) => r.amount > 0);
      if (orderSplit.length === 0) return; // this order got ₹0 of the bill
      ops.push({ updateOne: { filter: { _id: o._id }, update: { $set: { 'payment.split': orderSplit } } } });
    });

    if (ops.length === 0) { sessionsSkipped += 1; continue; }
    if (!dryRun) await Order.bulkWrite(ops, { ordered: false });
    sessionsBackfilled += 1;
    ordersBackfilled += ops.length;
  }

  return { sessionsScanned, sessionsBackfilled, ordersBackfilled, sessionsSkipped };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI required');
    process.exit(1);
  }
  const dryRun = process.argv.includes('--dry-run');
  const ridArg = process.argv.find((a) => a.startsWith('--restaurant='));
  const restaurantId = ridArg ? ridArg.split('=')[1] : undefined;

  await mongoose.connect(uri);
  console.log(
    `[backfill-order-payment-split] ${dryRun ? 'DRY RUN — ' : ''}` +
    `${restaurantId ? `restaurant=${restaurantId} ` : 'all restaurants '}`,
  );
  const result = await runBackfill({ dryRun, restaurantId });
  console.log('Backfill complete:', JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}
