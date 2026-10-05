import 'dotenv/config';
import mongoose from 'mongoose';
import Ingredient from '../models/v2/Ingredient.js';
import { suggestHsn, gstDefaultsEnabled } from '../services/v2/gstDefaults.js';
import { parseArgs, byRestaurant, writeSnapshot, printByRestaurant, DEFAULT_SNAPSHOT_DIR } from './backfillCli.js';

export { parseArgs };

/**
 * Suggest HSN + GST for v2 ingredients that have no rate yet (spec 2026-10-05
 * §9). Writes source 'hsn_default'. Never touches a row that already has a rate
 * — in particular never an owner's. Dry run unless --apply. --apply is refused
 * while gstDefaultsEnabled() is false (HSN table not yet owner-reviewed); a dry
 * run still reports what would be set. Counts are reported per restaurant, and
 * --apply first writes a rollback snapshot (the before-values of every row it
 * will change) to server/backfill-snapshots/.
 *   cd server && node src/scripts/backfill-ingredient-gst.js [--apply] [--restaurant <id>]
 */
export const DEFAULTS_DISABLED_MESSAGE = 'GST defaults are disabled: the HSN table is not owner-reviewed (set HSN_TABLE_META.ownerReviewed after review; HSN_DEFAULTS_ENABLED=true for staging only). Refusing --apply.';

export async function backfillIngredientGst({ apply = false, restaurantId = null, snapshotDir = DEFAULT_SNAPSHOT_DIR } = {}) {
  const defaultsEnabled = gstDefaultsEnabled();
  if (apply && !defaultsEnabled) throw new Error(DEFAULTS_DISABLED_MESSAGE);
  const q = { isActive: { $ne: false } };
  if (restaurantId) q.restaurantId = restaurantId;
  let skipped = 0;
  const planned = [];
  const counts = new Map();
  for await (const ing of Ingredient.find(q).select('restaurantId name category hsnCode gstRatePercent gstRateSource').lean().cursor()) {
    if (ing.gstRatePercent !== null && ing.gstRatePercent !== undefined) { skipped += 1; continue; }
    const s = suggestHsn(ing.name, ing.category);
    if (!s) { skipped += 1; continue; }
    planned.push({ ing, s });
    const rid = String(ing.restaurantId);
    counts.set(rid, (counts.get(rid) || 0) + 1);
  }
  let snapshotPath = null;
  if (apply && planned.length) {
    snapshotPath = writeSnapshot(snapshotDir, 'backfill-ingredient-gst', planned.map(({ ing }) => ({
      _id: String(ing._id),
      hsnCode: ing.hsnCode ?? null,
      gstRatePercent: ing.gstRatePercent ?? null,
      gstRateSource: ing.gstRateSource ?? null,
    })));
    for (const { ing, s } of planned) {
      await Ingredient.updateOne(
        { _id: ing._id, $or: [{ gstRatePercent: null }, { gstRatePercent: { $exists: false } }] },
        { $set: { gstRatePercent: s.ratePercent, gstRateSource: 'hsn_default', ...(ing.hsnCode ? {} : { hsnCode: s.hsnCode }) } },
      );
    }
  }
  return { suggested: planned.length, skipped, defaultsEnabled, byRestaurant: await byRestaurant(counts), snapshotPath };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exit(1); }
  const { apply, restaurantId } = args;
  if (!process.env.MONGODB_URI) { console.error('MONGODB_URI required'); process.exit(1); }
  if (apply && !gstDefaultsEnabled()) { console.error(DEFAULTS_DISABLED_MESSAGE); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI);
  const r = await backfillIngredientGst({ apply, restaurantId });
  if (!r.defaultsEnabled) console.log('Note: GST defaults are disabled (HSN table not owner-reviewed) — this dry run only shows what would be set once they are enabled.');
  if (r.snapshotPath) console.log(`Rollback snapshot: ${r.snapshotPath}`);
  console.log(`${apply ? 'Set' : 'Would set'} a GST default on ${r.suggested} ingredient(s); ${r.skipped} skipped.`);
  printByRestaurant(r.byRestaurant, apply ? 'set' : 'would set');
  await mongoose.disconnect();
}
