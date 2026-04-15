/**
 * Backfill fastPos + frequentItems on existing cafe restaurants.
 *
 * Context: cafe_starter and cafe_growth templates were updated to enable
 * these features. Restaurants that saved their plan before that change
 * have stale featureOverrides. This script merges the two flags into
 * plan.featureOverrides for every cafe restaurant.
 *
 * Usage:
 *   node src/scripts/backfillCafeFastPos.js          # report only (dry run)
 *   APPLY=1 node src/scripts/backfillCafeFastPos.js  # write changes
 */

import mongoose from 'mongoose';
import dotenv from 'dotenv';
dotenv.config();

if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI not set');
  process.exit(1);
}

const APPLY = process.env.APPLY === '1';

await mongoose.connect(process.env.MONGODB_URI);
await import('../models/Restaurant.js');
const Restaurant = mongoose.model('Restaurant');

const cafes = await Restaurant.find({ segment: 'cafe' }).select('name plan.featureOverrides plan.planTemplateKey').lean();

console.log(`Found ${cafes.length} cafe restaurant(s).`);
let toUpdate = 0;
const updates = [];

for (const r of cafes) {
  const overrides = r.plan?.featureOverrides || {};
  const needsFastPos = overrides.fastPos !== true;
  const needsFrequent = overrides.frequentItems !== true;
  if (!needsFastPos && !needsFrequent) continue;
  toUpdate++;
  updates.push({
    _id: r._id,
    name: r.name,
    template: r.plan?.planTemplateKey || '(none)',
    adding: [needsFastPos && 'fastPos', needsFrequent && 'frequentItems'].filter(Boolean),
  });
}

console.log(`${toUpdate} restaurant(s) need updating:`);
for (const u of updates) {
  console.log(`  ${u.name} [${u.template}] — adding: ${u.adding.join(', ')}`);
}

if (!APPLY) {
  console.log('\nDry run. Set APPLY=1 to persist.');
  await mongoose.disconnect();
  process.exit(0);
}

console.log('\nApplying…');
for (const u of updates) {
  const sets = {};
  if (u.adding.includes('fastPos')) sets['plan.featureOverrides.fastPos'] = true;
  if (u.adding.includes('frequentItems')) sets['plan.featureOverrides.frequentItems'] = true;
  await Restaurant.updateOne({ _id: u._id }, { $set: sets });
  console.log(`  updated ${u.name}`);
}

console.log(`\nDone. Updated ${updates.length} restaurant(s).`);
await mongoose.disconnect();
