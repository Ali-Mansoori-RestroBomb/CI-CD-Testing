/**
 * Flip a store's POS mode (settings.fastOrderMode) — the Flash POS switch.
 *
 *   node src/scripts/set-flash-pos-mode.js <slug-or-id> flash     # takeaway (Flash POS)
 *   node src/scripts/set-flash-pos-mode.js <slug-or-id> tables    # dine_in  (Fast POS)
 *   node src/scripts/set-flash-pos-mode.js <slug-or-id> both
 *   node src/scripts/set-flash-pos-mode.js <slug-or-id>           # read only, no write
 *
 * An optional THIRD argument sets the punch screen Flash POS renders:
 *
 *   node src/scripts/set-flash-pos-mode.js <slug-or-id> flash super
 *   node src/scripts/set-flash-pos-mode.js <slug-or-id> flash standard
 *
 * `super` is the single-scroll grid with an always-visible cart; `standard` is
 * OrderScreen with its category tabs. Nothing else writes
 * `settings.fastPos.punchScreen` — until this argument existed the only way to
 * set it was the owner's Settings screen, which made a scripted cutover
 * impossible. It only takes effect while fastOrderMode is `takeaway`
 * (SpotMapPage.jsx: superFlashActive), which is why it lives on this switch.
 *
 * Always prints the previous value first so the change can be reverted.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const MODES = { flash: 'takeaway', takeaway: 'takeaway', tables: 'dine_in', dine_in: 'dine_in', both: 'both' };

const [, , key, modeArg, screenArg] = process.argv;
if (!key) {
  console.error('Usage: node src/scripts/set-flash-pos-mode.js <slug-or-id> [flash|tables|both] [standard|super]');
  process.exit(1);
}

const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
await mongoose.connect(uri);

const query = mongoose.isValidObjectId(key)
  ? { _id: key }
  : { $or: [{ slug: key }, { name: new RegExp(`^${key}$`, 'i') }] };

const restaurant = await Restaurant.findOne(query).select('name slug segment settings.fastOrderMode settings.fastPos.punchScreen settings.serviceModel.mode flags.pickupBoard');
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
console.log(`  punchScreen BEFORE    : ${restaurant.settings?.fastPos?.punchScreen || '(unset → standard)'}`);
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

const beforeScreen = restaurant.settings?.fastPos?.punchScreen || 'standard';
const $set = { 'settings.fastOrderMode': next };
if (screenArg) {
  if (!['standard', 'super'].includes(screenArg)) {
    console.error(`\nUnknown punch screen "${screenArg}". Use one of: standard | super`);
    await mongoose.disconnect();
    process.exit(1);
  }
  $set['settings.fastPos.punchScreen'] = screenArg;
}
await Restaurant.updateOne({ _id: restaurant._id }, { $set });
console.log(`  fastOrderMode AFTER   : ${next}`);
if (screenArg) console.log(`  punchScreen AFTER     : ${screenArg}`);
console.log(`\nRevert with: node src/scripts/set-flash-pos-mode.js ${restaurant.slug} ${
  before.startsWith('(') ? 'both' : (before === 'takeaway' ? 'flash' : before === 'dine_in' ? 'tables' : 'both')
}${screenArg ? ` ${beforeScreen}` : ''}`);

await mongoose.disconnect();
