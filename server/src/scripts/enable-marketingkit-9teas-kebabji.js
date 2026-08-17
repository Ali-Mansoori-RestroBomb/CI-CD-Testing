import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

/**
 * Enable the Marketing Kit (`plan.featureOverrides.marketingKit = true`) for the
 * 9 Teas group (all branches) + Kebabji.
 *
 * These outlets are on the `enterprise` tier — which bundles marketingKit — but each
 * carries an explicit featureOverrides.marketingKit=false that switches it back off.
 * This flips that override to true. Idempotent: only writes rows not already true.
 *
 * Matches by the 9 Teas group id (all four branches share it), plus name fallbacks for
 * "9 teas" and "kebabji" so a mis-grouped outlet is still caught.
 *
 * NOTE: the "Post on Google" review flow also needs `settings.marketing.googleReviewUrl`
 * (+ googlePlaceId) set per outlet in Settings before it fully works — the flag only
 * unlocks the feature.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.dryRun=false]
 * @returns {Promise<{ matched:number, updated:number, outlets:Array<{name:string,was:*}>}>}
 */
const NINE_TEAS_GROUP_ID = '6a548ec1d92f1b99f5153cca';

export async function runEnable({ dryRun = false } = {}) {
  const filter = {
    $or: [
      { groupId: new mongoose.Types.ObjectId(NINE_TEAS_GROUP_ID) },
      { name: { $regex: /9\s*teas/i } },
      { name: { $regex: /kebabji/i } },
    ],
  };
  const outlets = await Restaurant.find(filter)
    .select('name plan.featureOverrides.marketingKit')
    .lean();
  const toUpdate = outlets.filter((r) => r.plan?.featureOverrides?.marketingKit !== true);

  if (!dryRun && toUpdate.length) {
    await Restaurant.updateMany(
      { _id: { $in: toUpdate.map((r) => r._id) } },
      { $set: { 'plan.featureOverrides.marketingKit': true } },
    );
  }
  return {
    matched: outlets.length,
    updated: dryRun ? 0 : toUpdate.length,
    outlets: outlets.map((r) => ({ name: r.name, was: r.plan?.featureOverrides?.marketingKit })),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  const dryRun = process.argv.includes('--dry-run');
  await mongoose.connect(uri);
  const result = await runEnable({ dryRun });
  console.log(`[enable-marketingkit-9teas-kebabji] ${dryRun ? 'DRY RUN — ' : ''}`, JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}
