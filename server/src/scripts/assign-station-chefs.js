/**
 * Put named chefs on a kitchen station, so Chotu has someone to ask.
 *
 *   node src/scripts/assign-station-chefs.js "<store>" "<station>" "<staff name>" [more names…]
 *   node src/scripts/assign-station-chefs.js "<store>" --list
 *   …add --apply to write.
 *
 * `stations[].chefCount` is a capacity number for ETA maths; `staffIds` is
 * identity, and it is what turns "a tandoor ticket" into "ask Ramesh". Until a
 * station has staffIds the spine is a deliberate no-op — better silence than a
 * stream of questions aimed at nobody.
 *
 * A stop-gap: the roster UI is S3. Read-only without --apply.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';

const [storeArg, stationArg, ...rest] = process.argv.slice(2);
const apply = process.argv.includes('--apply');
const names = rest.filter((a) => !a.startsWith('--'));
if (!storeArg) {
  console.error('Usage: node src/scripts/assign-station-chefs.js "<store>" "<station>" "<name>"… [--apply]');
  process.exit(1);
}
const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
if (!uri) { console.error('No Mongo URI (set USE_DEV_DB=1 for the test DB)'); process.exit(1); }

await mongoose.connect(uri);
const rx = new RegExp(storeArg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
let matches = await Restaurant.find({ name: rx }).select('name settings.kitchen.stations').lean();
// An exact (case-insensitive) name wins outright — otherwise "Sip & Kush" is
// forever ambiguous with "Sip & Kush — Test Branch B".
const exact = matches.filter((m) => m.name.toLowerCase() === storeArg.toLowerCase());
if (exact.length === 1) matches = exact;
if (matches.length !== 1) {
  console.log(matches.length ? `Multiple matches (${matches.length}) — refine the name:` : 'NOT FOUND:', storeArg);
  matches.forEach((m) => console.log(`  - ${m.name} | ${m._id}`));
  await mongoose.disconnect();
  process.exit(1);
}
const r = matches[0];
const stations = r.settings?.kitchen?.stations || [];
const staff = await Staff.find({ restaurantId: r._id }).select('name email role').lean();

console.log(`Store: ${r.name}  | id: ${r._id}`);
if (stationArg === '--list' || !stationArg) {
  console.log('\nStations:');
  stations.forEach((s) => console.log(`  ${s.name.padEnd(14)} chefs: ${(s.staffIds || []).length}`));
  console.log('\nStaff:');
  staff.forEach((s) => console.log(`  ${(s.name || s.email || '?').padEnd(24)} ${s.role}`));
  await mongoose.disconnect();
  process.exit(0);
}

const station = stations.find((s) => s.name.toLowerCase() === stationArg.toLowerCase());
if (!station) {
  console.log(`No station "${stationArg}". Have: ${stations.map((s) => s.name).join(', ')}`);
  await mongoose.disconnect();
  process.exit(1);
}
const chosen = names.map((n) => {
  const hit = staff.find((s) => (s.name || s.email || '').toLowerCase().includes(n.toLowerCase()));
  if (!hit) console.log(`  no staff matching "${n}"`);
  return hit;
}).filter(Boolean);

console.log(`\nStation "${station.name}" → ${chosen.map((s) => s.name || s.email).join(', ') || '(nobody)'}`);
if (!apply) {
  console.log('\n(dry run — re-run with --apply)');
} else {
  await Restaurant.updateOne(
    { _id: r._id, 'settings.kitchen.stations.name': station.name },
    { $set: { 'settings.kitchen.stations.$.staffIds': chosen.map((s) => s._id) } },
  );
  console.log('\nAPPLIED.');
}
await mongoose.disconnect();
