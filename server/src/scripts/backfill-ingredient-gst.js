import 'dotenv/config';
import mongoose from 'mongoose';
import Ingredient from '../models/v2/Ingredient.js';
import { suggestHsn, gstDefaultsEnabled } from '../services/v2/gstDefaults.js';

/**
 * Suggest HSN + GST for v2 ingredients that have no rate yet (spec 2026-10-05
 * §9). Writes source 'hsn_default'. Never touches a row that already has a rate
 * — in particular never an owner's. Dry run unless --apply. --apply is refused
 * while gstDefaultsEnabled() is false (HSN table not yet owner-reviewed); a dry
 * run still reports what would be set.
 *   cd server && node src/scripts/backfill-ingredient-gst.js [--apply] [--restaurant <id>]
 */
export const DEFAULTS_DISABLED_MESSAGE = 'GST defaults are disabled: the HSN table is not owner-reviewed (set HSN_TABLE_META.ownerReviewed after review; HSN_DEFAULTS_ENABLED=true for staging only). Refusing --apply.';

export async function backfillIngredientGst({ apply = false, restaurantId = null } = {}) {
  const defaultsEnabled = gstDefaultsEnabled();
  if (apply && !defaultsEnabled) throw new Error(DEFAULTS_DISABLED_MESSAGE);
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
  return { suggested, skipped, defaultsEnabled };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const apply = process.argv.includes('--apply');
  const i = process.argv.indexOf('--restaurant');
  const restaurantId = i > -1 ? process.argv[i + 1] : null;
  if (!process.env.MONGODB_URI) { console.error('MONGODB_URI required'); process.exit(1); }
  if (apply && !gstDefaultsEnabled()) { console.error(DEFAULTS_DISABLED_MESSAGE); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI);
  const r = await backfillIngredientGst({ apply, restaurantId });
  if (!r.defaultsEnabled) console.log('Note: GST defaults are disabled (HSN table not owner-reviewed) — this dry run only shows what would be set once they are enabled.');
  console.log(`${apply ? 'Set' : 'Would set'} a GST default on ${r.suggested} ingredient(s); ${r.skipped} skipped.`);
  await mongoose.disconnect();
}
