/**
 * Backfill GST into `Order.total` for orders that were punched before the tax was
 * applied at creation.
 *
 * Background: `order.total` used to be stored PRE-tax at creation and only became
 * GST-inclusive if something later re-billed the order (settle / void / add-round).
 * Every read surface — Orders page, orders summary, today's report, analytics —
 * sums `order.total`, so an outlet with GST configured reported a mix of taxed and
 * untaxed bills. Creation now bills through `computeSessionBill`; this script brings
 * the existing rows in line.
 *
 * Safety rules:
 *   - DRY RUN by default. Nothing is written without --apply.
 *   - Scoped to ONE restaurant. There is no "all restaurants" mode, on purpose.
 *   - Only rewrites an order whose stored total matches the UNTAXED recomputation.
 *     A total that already matches the taxed figure is left alone (idempotent), and
 *     anything that matches neither is reported as ambiguous and skipped rather
 *     than silently overwritten.
 *   - Cancelled / rejected / internal (free) orders are never touched.
 *   - Writes a rollback snapshot of every {_id, total} it changes before changing it.
 *
 * Run:
 *   cd server
 *   node src/scripts/backfill-order-gst.js --restaurant <id> [--from YYYY-MM-DD] [--apply]
 */

import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import TableSession from '../models/TableSession.js';
import { computeSessionBill, distributeSessionTotals } from '../services/sessionBill.service.js';

const SKIP_STATUSES = new Set(['cancelled', 'rejected']);
const PENNY = 0.01;

function parseArgs(argv) {
  const out = { apply: false, restaurant: null, from: null, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (a === '--restaurant') out.restaurant = argv[++i];
    else if (a === '--from') out.from = argv[++i];
    else if (a === '--out') out.out = argv[++i];
  }
  return out;
}

const near = (a, b) => Math.abs(Number(a) - Number(b)) < PENNY;

/** Bill one order at a given rate, mirroring how settle bills it. */
function billOrder(order, rate) {
  const proxy = order.manualDiscount ? { manualDiscount: order.manualDiscount } : {};
  const bill = computeSessionBill(proxy, [order], rate);
  return bill.grandTotal + (Number(order.deliveryCharge) || 0);
}

export async function backfill({ restaurantId, from, apply, outPath }) {
  const restaurant = await Restaurant.findById(restaurantId).lean();
  if (!restaurant) throw new Error(`Restaurant ${restaurantId} not found`);

  const rate = Number(restaurant.settings?.gstRatePercent) || 0;
  console.log(`[gst-backfill] ${restaurant.name} — GST rate ${rate}%`);
  if (rate <= 0) {
    console.log('[gst-backfill] GST is off for this outlet. Nothing to do.');
    return { scanned: 0, updated: 0, alreadyTaxed: 0, ambiguous: 0, skipped: 0 };
  }

  const query = { restaurantId: new mongoose.Types.ObjectId(restaurantId) };
  if (from) query.createdAt = { $gte: new Date(`${from}T00:00:00.000Z`) };

  const orders = await Order.find(query).lean();
  console.log(`[gst-backfill] scanned ${orders.length} orders`);

  // Session-billed rounds share ONE bill, so their per-order totals are a
  // proportional split of the session grand total — recomputing them one by one
  // would multiply a flat session discount by the number of rounds. Group them.
  const bySession = new Map();
  const standalone = [];
  for (const o of orders) {
    if (SKIP_STATUSES.has(o.status) || o.internal?.isInternal) continue;
    if (o.sessionId) {
      const k = String(o.sessionId);
      if (!bySession.has(k)) bySession.set(k, []);
      bySession.get(k).push(o);
    } else {
      standalone.push(o);
    }
  }

  const planned = [];
  const stats = { scanned: orders.length, updated: 0, alreadyTaxed: 0, ambiguous: 0, skipped: 0 };
  stats.skipped = orders.length - standalone.length - [...bySession.values()].flat().length;

  const consider = (order, taxed, untaxed) => {
    const stored = Number(order.total) || 0;
    if (near(stored, taxed)) { stats.alreadyTaxed += 1; return; }
    if (near(stored, untaxed)) { planned.push({ _id: order._id, orderNumber: order.orderNumber, from: stored, to: taxed }); return; }
    stats.ambiguous += 1;
    console.log(`  ? ${order.orderNumber || order._id}: stored ${stored}, untaxed ${untaxed}, taxed ${taxed} — skipped`);
  };

  for (const o of standalone) consider(o, billOrder(o, rate), billOrder(o, 0));

  const sessionIds = [...bySession.keys()];
  const sessions = sessionIds.length
    ? await TableSession.find({ _id: { $in: sessionIds } }).lean()
    : [];
  const sessionById = new Map(sessions.map((s) => [String(s._id), s]));

  for (const [sid, rounds] of bySession) {
    const session = sessionById.get(sid) || {};
    const taxedBill = computeSessionBill(session, rounds, rate);
    const untaxedBill = computeSessionBill(session, rounds, 0);
    const taxedParts = distributeSessionTotals(rounds, taxedBill.grandTotal, 0);
    const untaxedParts = distributeSessionTotals(rounds, untaxedBill.grandTotal, 0);
    rounds.forEach((o, i) => consider(o, taxedParts[i].total, untaxedParts[i].total));
  }

  stats.updated = planned.length;
  const delta = planned.reduce((s, p) => s + (p.to - p.from), 0);
  console.log(
    `[gst-backfill] to update: ${planned.length} | already taxed: ${stats.alreadyTaxed} | ` +
    `ambiguous: ${stats.ambiguous} | skipped (cancelled/internal): ${stats.skipped}`
  );
  console.log(`[gst-backfill] revenue delta if applied: +${Math.round(delta * 100) / 100}`);
  for (const p of planned.slice(0, 10)) console.log(`  ${p.orderNumber}: ${p.from} -> ${p.to}`);
  if (planned.length > 10) console.log(`  … and ${planned.length - 10} more`);

  if (!apply) {
    console.log('[gst-backfill] DRY RUN — nothing written. Re-run with --apply to commit.');
    return stats;
  }
  if (planned.length === 0) {
    console.log('[gst-backfill] nothing to write.');
    return stats;
  }

  const snapshot = outPath || path.join(process.cwd(), `gst-backfill-rollback-${restaurantId}-${Date.now()}.json`);
  fs.writeFileSync(snapshot, JSON.stringify(planned, null, 2));
  console.log(`[gst-backfill] rollback snapshot written to ${snapshot}`);

  const ops = planned.map((p) => ({
    updateOne: { filter: { _id: p._id }, update: { $set: { total: p.to } } },
  }));
  const result = await Order.bulkWrite(ops, { ordered: false });
  console.log(`[gst-backfill] applied — ${result.modifiedCount} orders updated.`);
  return stats;
}

const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.restaurant) {
    console.error('Usage: node src/scripts/backfill-order-gst.js --restaurant <id> [--from YYYY-MM-DD] [--apply]');
    process.exit(1);
  }
  // House convention: MONGODB_URI is prod; opt in to the dev/test DB explicitly.
  const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
  if (!uri) {
    console.error('No MongoDB URI. Set MONGODB_URI (or MONGODB_URI_DEV with USE_DEV_DB=1).');
    process.exit(1);
  }
  mongoose
    .connect(uri)
    .then(() => backfill({
      restaurantId: args.restaurant, from: args.from, apply: args.apply, outPath: args.out,
    }))
    .then(() => mongoose.disconnect())
    .then(() => process.exit(0))
    .catch((err) => { console.error('[gst-backfill] FAILED:', err.message); process.exit(1); });
}
