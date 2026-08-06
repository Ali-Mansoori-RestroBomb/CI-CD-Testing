import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

/**
 * The only writer of `Restaurant.flags.inventoryV2`.
 *
 * This flag is load-bearing for safety, not just for feature routing:
 * migrate-inventory-v2.js refuses to run against an outlet that has it set,
 * because re-migrating a trading outlet would roll back inventory it is
 * actively using. So cutover must set this flag BEFORE any v2 traffic
 * reaches the outlet, and clear it before any deliberate re-migration.
 *
 * @param {string|ObjectId} restaurantId
 * @param {boolean} enabled
 * @returns {Promise<{ restaurantId: string, enabled: boolean, previous: boolean }>}
 */
export async function setInventoryV2Flag(restaurantId, enabled) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const before = await Restaurant.findById(rid).select('flags.inventoryV2').lean();
  if (!before) throw new Error(`Restaurant ${restaurantId} not found`);

  await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.inventoryV2': !!enabled } });

  return {
    restaurantId: String(rid),
    enabled: !!enabled,
    previous: before.flags?.inventoryV2 === true,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  const restaurantId = process.argv[2];
  const state = process.argv[3];
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  if (!restaurantId || !['on', 'off'].includes(state)) {
    console.error('Usage: node src/scripts/set-inventory-v2-flag.js <restaurantId> <on|off>');
    process.exit(1);
  }
  await mongoose.connect(uri);
  const result = await setInventoryV2Flag(restaurantId, state === 'on');
  console.log(JSON.stringify(result, null, 2));
  console.log(result.enabled
    ? '\nOutlet is now on inventory v2. The migration script will refuse to re-run against it.'
    : '\nOutlet is back on legacy inventory.');
  await mongoose.disconnect();
}
