import mongoose from 'mongoose';
import StockLog from '../models/v2/StockLog.js';
import { parseWasteReason } from '../services/v2/wasteReason.js';

/**
 * One-off: give old v2 waste rows the structured reason Slice 7 added.
 * Dry run by default. Idempotent: only rows with no reason are touched, and
 * each update re-checks that.
 */
export async function backfillWasteReasons({ restaurantId, apply = false } = {}) {
  const filter = { type: 'waste', reason: { $exists: false } };
  if (restaurantId) filter.restaurantId = new mongoose.Types.ObjectId(String(restaurantId));
  const rows = await StockLog.find(filter).select('_id note').lean();
  const byReason = {};
  const ops = [];
  let unparsed = 0;
  for (const r of rows) {
    const reason = parseWasteReason(r.note);
    if (!reason) { unparsed += 1; continue; }
    byReason[reason] = (byReason[reason] || 0) + 1;
    ops.push({ updateOne: { filter: { _id: r._id, reason: { $exists: false } }, update: { $set: { reason } } } });
  }
  if (apply && ops.length) await StockLog.bulkWrite(ops, { ordered: false });
  return { scanned: rows.length, matched: ops.length, unparsed, byReason, applied: apply ? ops.length : 0 };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }

  // Parse arguments
  let restaurantId;
  let apply = false;
  for (const arg of process.argv.slice(2)) {
    if (arg === '--apply') {
      apply = true;
    } else if (arg.startsWith('--restaurant=')) {
      restaurantId = arg.slice('--restaurant='.length);
    }
  }

  await mongoose.connect(uri);
  const result = await backfillWasteReasons({ restaurantId, apply });
  console.log(JSON.stringify(result, null, 2));
  if (!apply) {
    console.log('Dry run — nothing written. Re-run with --apply.');
  }
  await mongoose.disconnect();
}
