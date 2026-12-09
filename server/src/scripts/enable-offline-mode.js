/**
 * Grant the `offlineMode` plan feature to a store.
 *
 * Offline mode is what lets a till register itself (POST /:rid/offline/device),
 * and that registration is the ONLY way a POS device becomes addressable — which
 * service-area printer routing needs, because a counter order carries no
 * meaningful table and the till is the only thing that can say which counter
 * rang it. Without this feature the Tills settings card stays empty for ever.
 *
 *   node src/scripts/enable-offline-mode.js "Jalaram"            # dry run
 *   node src/scripts/enable-offline-mode.js "Jalaram" --apply
 *
 * Writes plan.featureOverrides.offlineMode = true, so it passes hasPlanFeature
 * regardless of tier. Additive and reversible: set it false to withdraw.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const names = argv.filter((a) => a !== '--apply');
if (!names.length) {
  console.error('Usage: node src/scripts/enable-offline-mode.js "<name substring>" [--apply]');
  process.exit(1);
}

await mongoose.connect(process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI);
console.log(`db: ${mongoose.connection.name}   mode: ${apply ? 'APPLY' : 'dry run'}\n`);

let changed = 0;
for (const name of names) {
  const matches = await Restaurant.find(
    { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
    { name: 1, 'plan.tier': 1, 'plan.featureOverrides': 1 },
  ).lean();

  if (!matches.length) { console.log(`  ! no store matches "${name}"`); continue; }

  for (const r of matches) {
    const was = r.plan?.featureOverrides?.offlineMode === true;
    console.log(`  ${was ? 'ALREADY ON ' : 'WILL ENABLE'}  ${r.name}  (tier=${r.plan?.tier})`);
    if (was || !apply) continue;
    await Restaurant.updateOne({ _id: r._id }, { $set: { 'plan.featureOverrides.offlineMode': true } });
    changed += 1;
  }
}

console.log(`\n${changed} store(s) changed.`);
if (!apply) console.log('Dry run — nothing written. Re-run with --apply to commit.');
await mongoose.disconnect();
