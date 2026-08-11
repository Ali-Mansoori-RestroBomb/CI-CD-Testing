/**
 * Enable Sling POS voice for one restaurant by name.
 *
 *   node src/scripts/enable-posvoice.js "<name substring>"          # dry run
 *   node src/scripts/enable-posvoice.js "<name substring>" --apply  # write
 *
 * Sets plan.featureOverrides.posVoice = true (mic + /pos/voice routes) and
 * plan.featureOverrides.fastPos = true (the Fast POS page must render for the mic
 * to show). settings.fastPos.voiceEnabled defaults on, so it is not forced here.
 * Idempotent. Test punch/settle on Sip & Kush ONLY.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const name = process.argv[2];
const apply = process.argv.includes('--apply');
if (!name) {
  console.error('Usage: node src/scripts/enable-posvoice.js "<name>" [--apply]');
  process.exit(1);
}
const uri = process.env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI required (server/.env)'); process.exit(1); }

await mongoose.connect(uri);
const rx = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
const matches = await Restaurant.find({ name: rx })
  .select('name segment plan.tier plan.featureOverrides settings.fastPos')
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
console.log(`Found: ${r.name}  | segment: ${r.segment}  | tier: ${r.plan?.tier || 'starter'}  | id: ${r._id}`);
console.log(`  current: posVoice = ${r.plan?.featureOverrides?.posVoice} | fastPos = ${r.plan?.featureOverrides?.fastPos} | voiceEnabled = ${r.settings?.fastPos?.voiceEnabled}`);

if (!apply) {
  console.log('\n(dry run — re-run with --apply to enable posVoice + fastPos)');
} else {
  await Restaurant.updateOne({ _id: r._id }, {
    $set: {
      'plan.featureOverrides.posVoice': true,
      'plan.featureOverrides.fastPos': true,
    },
  });
  console.log(`\nAPPLIED: posVoice + fastPos enabled for ${r.name}. Open /qsr-pos and tap Voice.`);
}
await mongoose.disconnect();
