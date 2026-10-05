import 'dotenv/config';
import mongoose from 'mongoose';
import Ingredient from '../models/v2/Ingredient.js';
import { suggestHsn } from '../services/v2/gstDefaults.js';

/**
 * Suggest HSN + GST for v2 ingredients that have no rate yet (spec 2026-10-05
 * §9). Writes source 'hsn_default'. Never touches a row that already has a rate
 * — in particular never an owner's. Dry run unless --apply.
 *   cd server && node src/scripts/backfill-ingredient-gst.js [--apply] [--restaurant <id>]
 */
export async function backfillIngredientGst({ apply = false, restaurantId = null } = {}) {
  const q = { isActive: { $ne: false } };
  if (restaurantId) q.restaurantId = restaurantId;
  let suggested = 0; let skipped = 0;
  for await (const ing of Ingredient.find(q).select('name category hsnCode gstRatePercent').lean().cursor()) {
    if (ing.gstRatePercent !== null && ing.gstRatePercent !== undefined) { skipped += 1; continue; }
    const s = suggestHsn(ing.name, ing.category);
    if (!s) { skipped += 1; continue; }
    suggested += 1;
    if (!apply) continue;
    await Ingredient.updateOne(
      { _id: ing._id, $or: [{ gstRatePercent: null }, { gstRatePercent: { $exists: false } }] },
      { $set: { gstRatePercent: s.ratePercent, gstRateSource: 'hsn_default', ...(ing.hsnCode ? {} : { hsnCode: s.hsnCode }) } },
    );
  }
  return { suggested, skipped };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const apply = process.argv.includes('--apply');
  const i = process.argv.indexOf('--restaurant');
  const restaurantId = i > -1 ? process.argv[i + 1] : null;
  if (!process.env.MONGODB_URI) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI);
  const r = await backfillIngredientGst({ apply, restaurantId });
  console.log(`${apply ? 'Set' : 'Would set'} a GST default on ${r.suggested} ingredient(s); ${r.skipped} skipped.`);
  await mongoose.disconnect();
}
