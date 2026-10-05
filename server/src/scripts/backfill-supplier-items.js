import 'dotenv/config';
import mongoose from 'mongoose';
import Ingredient from '../models/v2/Ingredient.js';
import SupplierItem from '../models/v2/SupplierItem.js';
import { parseArgs, byRestaurant, writeSnapshot, printByRestaurant, DEFAULT_SNAPSHOT_DIR } from './backfillCli.js';

export { parseArgs };

/**
 * One SupplierItem per v2 bought ingredient that names a supplier (spec
 * 2026-10-05 §5.3). Idempotent: an existing (restaurant, supplier, ingredient)
 * row is left alone. Dry run unless --apply. Counts are reported per
 * restaurant, and --apply first writes a rollback snapshot (every
 * (restaurant, supplier, ingredient) it will insert) to server/backfill-snapshots/.
 *   cd server && node src/scripts/backfill-supplier-items.js [--apply] [--restaurant <id>]
 */
export async function backfillSupplierItems({ apply = false, restaurantId = null, snapshotDir = DEFAULT_SNAPSHOT_DIR } = {}) {
  const q = { kind: { $ne: 'made' }, isActive: { $ne: false }, supplierId: { $ne: null } };
  if (restaurantId) q.restaurantId = restaurantId;
  let skipped = 0;
  const planned = [];
  const counts = new Map();
  for await (const ing of Ingredient.find(q).lean().cursor()) {
    const key = { restaurantId: ing.restaurantId, supplierId: ing.supplierId, ingredientId: ing._id };
    if (await SupplierItem.exists(key)) { skipped += 1; continue; }
    planned.push({ ing, key });
    const rid = String(ing.restaurantId);
    counts.set(rid, (counts.get(rid) || 0) + 1);
  }
  let snapshotPath = null;
  if (apply && planned.length) {
    snapshotPath = writeSnapshot(snapshotDir, 'backfill-supplier-items', planned.map(({ key }) => ({
      restaurantId: String(key.restaurantId), supplierId: String(key.supplierId), ingredientId: String(key.ingredientId),
    })));
    for (const { ing, key } of planned) {
      const pack = Number(ing.packSize) > 0 ? Number(ing.packSize) : 1;
      const cost = Number(ing.cost) || 0;
      await SupplierItem.updateOne(key, {
        $setOnInsert: {
          ...key,
          supplierItemName: ing.name,
          purchaseUnit: ing.purchaseUnit || undefined,
          packSize: Number(ing.packSize) > 0 ? Number(ing.packSize) : undefined,
          lastPrice: cost > 0 ? Math.round(cost * pack * 100) / 100 : undefined,
          lastPricePerStockUnit: cost > 0 ? cost : undefined,
          hsnCode: ing.hsnCode || undefined,
          gstRatePercent: ing.gstRatePercent ?? null,
          isPreferred: true,
        },
      }, { upsert: true });
    }
  }
  return { created: planned.length, skipped, byRestaurant: await byRestaurant(counts), snapshotPath };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exit(1); }
  const { apply, restaurantId } = args;
  if (!process.env.MONGODB_URI) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI);
  const r = await backfillSupplierItems({ apply, restaurantId });
  if (r.snapshotPath) console.log(`Rollback snapshot: ${r.snapshotPath}`);
  console.log(`${apply ? 'Created' : 'Would create'} ${r.created} supplier item(s); ${r.skipped} already existed.`);
  printByRestaurant(r.byRestaurant, apply ? 'created' : 'would create');
  await mongoose.disconnect();
}
