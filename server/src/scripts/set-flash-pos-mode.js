/**
 * Flip a store's POS mode (settings.fastOrderMode) — the Flash POS switch.
 *
 *   node src/scripts/set-flash-pos-mode.js <slug-or-id> flash     # takeaway (Flash POS)
 *   node src/scripts/set-flash-pos-mode.js <slug-or-id> tables    # dine_in  (Fast POS)
 *   node src/scripts/set-flash-pos-mode.js <slug-or-id> both
 *   node src/scripts/set-flash-pos-mode.js <slug-or-id>           # read only, no write
 *
 * Always prints the previous value first so the change can be reverted.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const MODES = { flash: 'takeaway', takeaway: 'takeaway', tables: 'dine_in', dine_in: 'dine_in', both: 'both' };

const [, , key, modeArg] = process.argv;
if (!key) {
  console.error('Usage: node src/scripts/set-flash-pos-mode.js <slug-or-id> [flash|tables|both]');
  process.exit(1);
}

const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
await mongoose.connect(uri);

const query = mongoose.isValidObjectId(key)
  ? { _id: key }
  : { $or: [{ slug: key }, { name: new RegExp(`^${key}$`, 'i') }] };

const restaurant = await Restaurant.findOne(query).select('name slug segment settings.fastOrderMode settings.serviceModel.mode flags.pickupBoard');
if (!restaurant) {
  console.error(`No restaurant matched "${key}"`);
  await mongoose.disconnect();
  process.exit(1);
}

const before = restaurant.settings?.fastOrderMode || '(unset → defaults to both)';
console.log(`${restaurant.name} (${restaurant.slug})`);
console.log(`  db                    : ${mongoose.connection.name}`);
console.log(`  segment               : ${restaurant.segment}`);
console.log(`  fastOrderMode BEFORE  : ${before}`);
console.log(`  serviceModel.mode     : ${restaurant.settings?.serviceModel?.mode || '(unset)'}`);
console.log(`  flags.pickupBoard     : ${restaurant.flags?.pickupBoard === true}`);

if (!modeArg) {
  console.log('\nRead-only (no mode argument given) — nothing written.');
  await mongoose.disconnect();
  process.exit(0);
}

const next = MODES[modeArg];
if (!next) {
  console.error(`\nUnknown mode "${modeArg}". Use one of: flash | tables | both`);
  await mongoose.disconnect();
  process.exit(1);
}

await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.fastOrderMode': next } });
console.log(`  fastOrderMode AFTER   : ${next}`);
console.log(`\nRevert with: node src/scripts/set-flash-pos-mode.js ${restaurant.slug} ${
  before.startsWith('(') ? 'both' : (before === 'takeaway' ? 'flash' : before === 'dine_in' ? 'tables' : 'both')
}`);

await mongoose.disconnect();
