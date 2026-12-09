/**
 * Make historical orders satisfy the Sales identity WITHOUT moving any money.
 *
 *   netSales = itemSales − discounts + charges + gstCollected + roundOff + delivery
 *
 * `order.roundOff` was written once at punch and never refreshed when the order was
 * re-billed, so it does not describe the rounding actually embedded in the stored
 * total. Bills taxed under the old per-round rule drift further still.
 *
 * The stored total is NOT touched — it is what the customer paid and what the
 * tenders reconcile to. Instead each bill's roundOff is set to the residue that
 * total actually carries:
 *
 *   roundOff = storedTotal − delivery − (taxable + tax)
 *
 * For a table the rounding belongs to the BILL, so it lands on the first round and
 * the rest are zeroed — Σ roundOff then equals the rounding really applied.
 *
 * Refuses to write a residue larger than ±1 per round, which would mean the total
 * is not explained by its own items rather than merely rounded.
 *
 *   node src/scripts/backfill-order-roundoff.js --restaurant <id> [--from YYYY-MM-DD] [--apply]
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import TableSession from '../models/TableSession.js';
import { computeSessionBill } from '../services/sessionBill.service.js';

const DEAD = ['cancelled', 'rejected'];
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function parseArgs(argv) {
  const out = { apply: false, restaurant: null, from: null, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--apply') out.apply = true;
    else if (argv[i] === '--restaurant') out.restaurant = argv[++i];
    else if (argv[i] === '--from') out.from = argv[++i];
    else if (argv[i] === '--out') out.out = argv[++i];
  }
  return out;
}

export async function backfillRoundOff({ restaurantId, from, apply, outPath }) {
  const restaurant = await Restaurant.findById(restaurantId).lean();
  if (!restaurant) throw new Error(`Restaurant ${restaurantId} not found`);
  const rate = restaurant.settings?.gstRatePercent;
  console.log(`[roundoff] ${restaurant.name} — GST rate ${rate ?? 0}%`);

  const q = { restaurantId: new mongoose.Types.ObjectId(restaurantId), status: { $nin: DEAD }, 'internal.isInternal': { $ne: true } };
  if (from) q.createdAt = { $gte: new Date(`${from}T00:00:00.000Z`) };
  const orders = await Order.find(q).lean();

  const bySession = new Map();
  const standalone = [];
  for (const o of orders) {
    if (o.sessionId) {
      const k = String(o.sessionId);
      if (!bySession.has(k)) bySession.set(k, []);
      bySession.get(k).push(o);
    } else standalone.push(o);
  }
  const sessions = bySession.size
    ? await TableSession.find({ _id: { $in: [...bySession.keys()] } }).lean()
    : [];
  const sMap = new Map(sessions.map((s) => [String(s._id), s]));

  const planned = [];
  const refused = [];
  const stats = { bills: 0, changed: 0, alreadyRight: 0, refused: 0 };

  const consider = (label, rounds, session) => {
    stats.bills += 1;
    const bill = computeSessionBill(session || (rounds[0].manualDiscount ? { manualDiscount: rounds[0].manualDiscount } : {}), rounds, rate);
    const delivery = rounds.reduce((a, o) => a + (Number(o.deliveryCharge) || 0), 0);
    const stored = rounds.reduce((a, o) => a + (Number(o.total) || 0), 0);
    const residue = round2(stored - delivery - (bill.taxableValue + bill.totalTax));

    if (Math.abs(residue) > rounds.length) { // more than a rupee per round → not rounding
      stats.refused += 1;
      refused.push({ label, stored, expected: round2(bill.taxableValue + bill.totalTax + delivery), residue });
      return;
    }
    const current = rounds.map((o) => Number(o.roundOff) || 0);
    const wanted = rounds.map((_, i) => (i === 0 ? residue : 0));
    if (current.every((v, i) => Math.abs(v - wanted[i]) < 0.005)) { stats.alreadyRight += 1; return; }

    stats.changed += 1;
    rounds.forEach((o, i) => {
      if (Math.abs(current[i] - wanted[i]) < 0.005) return;
      planned.push({ _id: o._id, orderNumber: o.orderNumber, from: current[i], to: wanted[i] });
    });
  };

  for (const o of standalone) consider(o.orderNumber, [o], null);
  for (const [sid, rounds] of bySession) {
    rounds.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    consider(`${rounds[0].orderNumber} (x${rounds.length})`, rounds, sMap.get(sid) || {});
  }

  const delta = planned.reduce((s, p) => s + (p.to - p.from), 0);
  console.log(`[roundoff] bills ${stats.bills} | to correct ${stats.changed} | already right ${stats.alreadyRight} | refused ${stats.refused}`);
  console.log(`[roundoff] rows to write: ${planned.length} | Σ roundOff moves by ${round2(delta)}`);
  for (const p of planned.slice(0, 10)) console.log(`   ${p.orderNumber}: ${p.from} -> ${p.to}`);
  if (planned.length > 10) console.log(`   … and ${planned.length - 10} more`);
  for (const r of refused.slice(0, 10)) console.log(`   ? ${r.label}: stored ${r.stored}, items+tax ${r.expected}, residue ${r.residue} — left alone`);

  if (!apply) { console.log('[roundoff] DRY RUN — nothing written.'); return stats; }
  if (!planned.length) { console.log('[roundoff] nothing to write.'); return stats; }

  const snapshot = outPath || path.join(process.cwd(), `roundoff-rollback-${restaurantId}-${Date.now()}.json`);
  fs.writeFileSync(snapshot, JSON.stringify(planned, null, 2));
  console.log(`[roundoff] rollback snapshot → ${snapshot}`);

  const res = await Order.bulkWrite(
    planned.map((p) => ({ updateOne: { filter: { _id: p._id }, update: { $set: { roundOff: p.to } } } })),
    { ordered: false },
  );
  console.log(`[roundoff] applied — ${res.modifiedCount} orders updated.`);
  return stats;
}

const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.restaurant) { console.error('--restaurant <id> required'); process.exit(1); }
  const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
  if (!uri) { console.error('No MongoDB URI.'); process.exit(1); }
  mongoose.connect(uri)
    .then(() => backfillRoundOff({ restaurantId: args.restaurant, from: args.from, apply: args.apply, outPath: args.out }))
    .then(() => mongoose.disconnect())
    .then(() => process.exit(0))
    .catch((e) => { console.error('[roundoff] FAILED:', e.message); process.exit(1); });
}
