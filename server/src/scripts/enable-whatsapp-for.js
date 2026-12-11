/**
 * Enable the WhatsApp feature (e-bill + pulse) for one restaurant by name.
 *
 *   node src/scripts/enable-whatsapp-for.js "<name substring>"          # dry run
 *   node src/scripts/enable-whatsapp-for.js "<name substring>" --apply  # write
 *
 * Sets plan.featureOverrides.whatsapp = true (so hasPlanFeature passes regardless
 * of tier) + settings.whatsapp.ebillEnabled/pulseEnabled = true. Idempotent.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const name = process.argv[2];
const apply = process.argv.includes('--apply');
if (!name) {
  console.error('Usage: node src/scripts/enable-whatsapp-for.js "<name>" [--apply]');
  process.exit(1);
}
const uri = process.env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI required (server/.env)'); process.exit(1); }

await mongoose.connect(uri);
const rx = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
const matches = await Restaurant.find({ name: rx })
  .select('name segment plan.tier plan.featureOverrides settings.whatsapp integrations.whatsapp owner.phone')
  .lean();

if (!matches.length) {
  console.log('NOT FOUND matching:', name);
  await mongoose.disconnect();
  process.exit(1);
}
if (matches.length > 1) {
  console.log(`Multiple matches (${matches.length}) — refine the name:`);
  matches.forEach((m) => console.log(`  - ${m.name}  | segment: ${m.segment}  | id: ${m._id}`));
  await mongoose.disconnect();
  process.exit(1);
}

const r = matches[0];
console.log(`Found: ${r.name}  | segment: ${r.segment}  | tier: ${r.plan?.tier || 'starter'}`);
console.log(`  owner.phone: ${r.owner?.phone || '(none)'}`);
console.log(`  current: whatsapp override = ${r.plan?.featureOverrides?.whatsapp} | ebillEnabled = ${r.settings?.whatsapp?.ebillEnabled} | pulseEnabled = ${r.settings?.whatsapp?.pulseEnabled}`);
console.log(`  instanceKey (for linking): restaurant_${r._id}`);

if (!apply) {
  console.log('\n(dry run — re-run with --apply to enable the whatsapp feature + e-bill + pulse)');
} else {
  await Restaurant.updateOne({ _id: r._id }, {
    $set: {
      'plan.featureOverrides.whatsapp': true,
      'settings.whatsapp.ebillEnabled': true,
      'settings.whatsapp.pulseEnabled': true,
    },
  });
  console.log(`\nAPPLIED: whatsapp feature + e-bill + pulse enabled for ${r.name}.`);
}
await mongoose.disconnect();
