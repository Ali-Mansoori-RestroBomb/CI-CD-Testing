/**
 * Stopgap for a stuck settle: "Order validation failed: kotPrints.N.triggeredBy:
 * `reconcile` is not a valid enum value for path `triggeredBy`."
 *
 * Root cause (fixed in code, not yet deployed at the time this script exists):
 * Order.kotPrints.triggeredBy's enum never included 'reconcile', which
 * kot.service.js writes via a validator-skipping `findByIdAndUpdate` + `$push`.
 * The value lands fine at write time; the FIRST plain `.save()` on that same
 * order afterward (settle, cancel, decrement, ...) validates the whole
 * document and refuses it, even though that save never touches kotPrints.
 *
 * This is a one-order-at-a-time stopgap for restaurants hit before the real
 * fix (server/src/models/Order.js) is deployed — it does not touch any other
 * order and does not require a deploy. Rewrites the offending entry's
 * triggeredBy from 'reconcile' to 'manual-reprint' (closest existing enum
 * value for "a KOT printed after the initial auto-punch") so the document
 * validates again. Once the real fix ships, this script has nothing left to
 * do anywhere.
 *
 *   node src/scripts/fix-kotprints-reconcile-value.js "Paratha Point" ORD-0190              # dry run
 *   node src/scripts/fix-kotprints-reconcile-value.js "Paratha Point" ORD-0190 --apply
 *
 * orderNumber is per-restaurant, not globally unique — the restaurant name
 * (substring match) is required so this can never touch the wrong store's
 * order sharing the same number.
 *
 * Rollback:
 *   node src/scripts/fix-kotprints-reconcile-value.js --rollback=<snapshot.json> --apply
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const rollbackArg = argv.find((a) => a.startsWith('--rollback='));
const positional = argv.filter((a) => !a.startsWith('--'));
const [restaurantName, orderNumber] = positional;
const SNAPSHOT_DIR = process.env.RB_SNAPSHOT_DIR || '/tmp';

function fail(msg) { console.error(msg); process.exit(1); }

async function rollback(file) {
  const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Rollback from ${file} — order ${snapshot.orderNumber} (${snapshot._id}), taken ${snapshot.takenAt}`);
  if (!apply) { console.log('\nDry run. Re-run with --apply to restore.'); return; }
  const res = await Order.updateOne(
    { _id: snapshot._id },
    { $set: { kotPrints: snapshot.kotPrints } }
  );
  console.log(res.modifiedCount ? 'Restored.' : 'Nothing modified (order missing or already matches).');
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`db: ${mongoose.connection.db.databaseName}\n`);

  if (rollbackArg) { await rollback(rollbackArg.split('=')[1]); return; }
  if (!restaurantName || !orderNumber) fail('Usage: node fix-kotprints-reconcile-value.js "<restaurant name>" <ORDER-NUMBER> [--apply]');

  const restaurant = await Restaurant.findOne(
    { name: new RegExp(restaurantName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
    { name: 1 }
  ).lean();
  if (!restaurant) fail(`No restaurant matched: ${restaurantName}`);
  console.log(`restaurant: ${restaurant.name} (${restaurant._id})`);

  const order = await Order.findOne({ restaurantId: restaurant._id, orderNumber }).select('orderNumber kotPrints').lean();
  if (!order) fail(`No order ${orderNumber} found for ${restaurant.name}`);

  const badIdx = (order.kotPrints || []).findIndex((k) => k.triggeredBy === 'reconcile');
  if (badIdx === -1) {
    console.log(`${orderNumber} has no 'reconcile' kotPrints entry — nothing to fix (maybe already fixed, or the real code fix is deployed and it never needed this).`);
    return;
  }

  console.log(`${orderNumber} — bad entry at kotPrints[${badIdx}]:`);
  console.log(JSON.stringify(order.kotPrints[badIdx], null, 2));

  if (!apply) {
    console.log(`\nDry run — would set kotPrints[${badIdx}].triggeredBy: 'reconcile' -> 'manual-reprint'. Re-run with --apply.`);
    return;
  }

  const file = path.join(SNAPSHOT_DIR, `fix-kotprints-reconcile-${order._id}-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify({
    takenAt: new Date().toISOString(),
    _id: String(order._id),
    orderNumber: order.orderNumber,
    kotPrints: order.kotPrints,
  }, null, 2));
  console.log(`\nRollback snapshot: ${file}`);

  const res = await Order.updateOne(
    { _id: order._id, restaurantId: restaurant._id, 'kotPrints.triggeredBy': 'reconcile' },
    { $set: { 'kotPrints.$[elem].triggeredBy': 'manual-reprint' } },
    { arrayFilters: [{ 'elem.triggeredBy': 'reconcile' }] }
  );
  console.log(res.modifiedCount ? `Fixed ${orderNumber}.` : 'Nothing modified — check the order still exists and still has the bad value.');
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
