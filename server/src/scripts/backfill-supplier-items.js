import 'dotenv/config';
import mongoose from 'mongoose';
import Ingredient from '../models/v2/Ingredient.js';
import SupplierItem from '../models/v2/SupplierItem.js';

/**
 * One SupplierItem per v2 bought ingredient that names a supplier (spec
 * 2026-10-05 §5.3). Idempotent: an existing (restaurant, supplier, ingredient)
 * row is left alone. Dry run unless --apply.
 *   cd server && node src/scripts/backfill-supplier-items.js [--apply] [--restaurant <id>]
 */
export async function backfillSupplierItems({ apply = false, restaurantId = null } = {}) {
  const q = { kind: { $ne: 'made' }, isActive: { $ne: false }, supplierId: { $ne: null } };
  if (restaurantId) q.restaurantId = restaurantId;
  let created = 0; let skipped = 0;
  for await (const ing of Ingredient.find(q).lean().cursor()) {
    const key = { restaurantId: ing.restaurantId, supplierId: ing.supplierId, ingredientId: ing._id };
    if (await SupplierItem.exists(key)) { skipped += 1; continue; }
    created += 1;
    if (!apply) continue;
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
  return { created, skipped };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const apply = process.argv.includes('--apply');
  const i = process.argv.indexOf('--restaurant');
  const restaurantId = i > -1 ? process.argv[i + 1] : null;
  if (!process.env.MONGODB_URI) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI);
  const r = await backfillSupplierItems({ apply, restaurantId });
  console.log(`${apply ? 'Created' : 'Would create'} ${r.created} supplier item(s); ${r.skipped} already existed.`);
  await mongoose.disconnect();
}
