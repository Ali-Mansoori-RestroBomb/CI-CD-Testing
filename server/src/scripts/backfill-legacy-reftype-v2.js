import mongoose from 'mongoose';
import StockLog from '../models/v2/StockLog.js';
import LegacyStockLog from '../models/StockLog.js';

/**
 * One-off: give migrated rows written before `legacyReferenceType` existed
 * (migrateLedger, server/src/scripts/migrate-inventory-v2.js) the legacy
 * row's own referenceType, so a stock report / COGS reader can tell a
 * migrated cancel give-back from a migrated sale.
 *
 * Dry run by default. Idempotent: only rows with no legacyReferenceType are
 * scanned, and each update re-checks that. A legacy row that no longer
 * exists (deleted, or the reference never resolved) is counted in
 * `missingLegacy` rather than silently skipped.
 */
export async function backfillLegacyReferenceTypes({ restaurantId, apply = false } = {}) {
  const filter = { referenceType: 'migration', legacyId: { $exists: true }, legacyReferenceType: { $exists: false } };
  if (restaurantId) filter.restaurantId = new mongoose.Types.ObjectId(String(restaurantId));
  const rows = await StockLog.find(filter).select('_id legacyId').lean();

  const legacyIds = [...new Set(rows.map((r) => String(r.legacyId)))].map((id) => new mongoose.Types.ObjectId(id));
  const legacyRows = legacyIds.length
    ? await LegacyStockLog.find({ _id: { $in: legacyIds } }).select('_id referenceType').lean()
    : [];
  const legacyById = new Map(legacyRows.map((r) => [String(r._id), r.referenceType]));

  const byType = {};
  const ops = [];
  let missingLegacy = 0;
  for (const r of rows) {
    const key = String(r.legacyId);
    if (!legacyById.has(key)) { missingLegacy += 1; continue; }
    const legacyReferenceType = legacyById.get(key);
    if (!legacyReferenceType) continue; // legacy row exists but never had a referenceType — nothing to carry
    byType[legacyReferenceType] = (byType[legacyReferenceType] || 0) + 1;
    ops.push({
      updateOne: {
        filter: { _id: r._id, legacyReferenceType: { $exists: false } },
        update: { $set: { legacyReferenceType } },
      },
    });
  }
  if (apply && ops.length) await StockLog.bulkWrite(ops, { ordered: false });
  return { scanned: rows.length, matched: ops.length, missingLegacy, byType, applied: apply ? ops.length : 0 };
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
  const result = await backfillLegacyReferenceTypes({ restaurantId, apply });
  console.log(JSON.stringify(result, null, 2));
  if (!apply) {
    console.log('Dry run — nothing written. Re-run with --apply.');
  }
  await mongoose.disconnect();
}
