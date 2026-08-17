import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

/**
 * Enable the extended (9 Teas-style) daily cash register report — "GRAND TOTAL SALE"
 * + "Float kept for tomorrow" / "Cash to bank" — for the 9 Teas group only. Every
 * other restaurant keeps the standard daily report (the flag is off by default).
 *
 * Sets `Restaurant.flags.dailyReportBankOut = true` on all outlets in the 9 Teas
 * group. Idempotent. Matches by the group id (all four branches share it), with a
 * name fallback so a mis-grouped outlet is still caught.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.dryRun=false]
 * @returns {Promise<{ matched:number, updated:number, outlets:string[] }>}
 */
const NINE_TEAS_GROUP_ID = '6a548ec1d92f1b99f5153cca';

export async function runEnable({ dryRun = false } = {}) {
  const filter = {
    $or: [
      { groupId: new mongoose.Types.ObjectId(NINE_TEAS_GROUP_ID) },
      { name: { $regex: /9\s*teas/i } },
    ],
  };
  const outlets = await Restaurant.find(filter).select('name flags.dailyReportBankOut').lean();
  const toUpdate = outlets.filter((r) => r.flags?.dailyReportBankOut !== true);

  if (!dryRun && toUpdate.length) {
    await Restaurant.updateMany(
      { _id: { $in: toUpdate.map((r) => r._id) } },
      { $set: { 'flags.dailyReportBankOut': true } },
    );
  }
  return {
    matched: outlets.length,
    updated: dryRun ? 0 : toUpdate.length,
    outlets: outlets.map((r) => r.name),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  const dryRun = process.argv.includes('--dry-run');
  await mongoose.connect(uri);
  const result = await runEnable({ dryRun });
  console.log(`[enable-daily-report-bankout-9teas] ${dryRun ? 'DRY RUN — ' : ''}`, JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}
