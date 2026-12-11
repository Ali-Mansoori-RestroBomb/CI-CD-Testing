/**
 * Let staff punch takeaway on the POS for a store that is currently dine-in only.
 *
 * `settings.takeawayEnabled` is NOT the control people expect. What actually hides
 * the Takeaway button is `settings.fastOrderMode`: OrderScreen only renders it for
 * 'both' or 'takeaway', and the `t` shortcut is gated to 'both'. A store can have
 * takeawayEnabled:true and still have no way to punch one.
 *
 * So this sets fastOrderMode to 'both' (dine-in AND takeaway, plus delivery if that
 * is separately enabled) and makes sure takeawayEnabled is on.
 *
 * Does NOT touch delivery. Delivery needs coordinates or serviceable pincodes, a
 * charge and a minimum order — turning it on without those accepts every address at
 * a zero fee (see delivery.service.js's no-coordinates fallback).
 *
 *   node src/scripts/enable-takeaway-punch.js "Benne Podi"           # dry run
 *   node src/scripts/enable-takeaway-punch.js "Benne Podi" --apply   # writes
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const APPLY = process.argv.includes('--apply');
const nameArg = process.argv.slice(2).find((a) => !a.startsWith('--'));

if (!nameArg) {
  console.error('Usage: node src/scripts/enable-takeaway-punch.js "<store name>" [--apply]');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);
const db = mongoose.connection.db;
console.log(`\nDatabase: ${db.databaseName}   mode: ${APPLY ? 'APPLY (writes)' : 'DRY RUN (no writes)'}\n`);

const col = db.collection('restaurants');
const escaped = nameArg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const matches = await col
  .find({ name: new RegExp(escaped, 'i') }, { projection: { name: 1, segment: 1, settings: 1, plan: 1 } })
  .toArray();

if (matches.length === 0) {
  console.error(`No store matching "${nameArg}".`);
  process.exit(1);
}
if (matches.length > 1) {
  // Refuse rather than guess — this writes to a live store.
  console.error(`"${nameArg}" matches ${matches.length} stores: ${matches.map((m) => m.name).join(', ')}`);
  console.error('Narrow the name so exactly one matches.');
  process.exit(1);
}

const r = matches[0];
const s = r.settings || {};
const changes = {};
if (s.fastOrderMode !== 'both') changes['settings.fastOrderMode'] = 'both';
if (s.takeawayEnabled !== true) changes['settings.takeawayEnabled'] = true;

console.log(`Store: ${r.name}   ${r._id}   segment=${r.segment}   plan=${r.plan?.tier} (active=${r.plan?.isActive})\n`);
console.log(`  fastOrderMode    ${String(s.fastOrderMode ?? '(unset)').padEnd(12)} -> ${changes['settings.fastOrderMode'] ?? '(unchanged)'}`);
console.log(`  takeawayEnabled  ${String(s.takeawayEnabled).padEnd(12)} -> ${'settings.takeawayEnabled' in changes ? changes['settings.takeawayEnabled'] : '(unchanged)'}`);
console.log(`\n  untouched: deliveryEnabled=${s.deliveryEnabled}  (delivery needs coords/pincodes + a charge first)`);

if (Object.keys(changes).length === 0) {
  console.log('\nNothing to change — staff can already punch takeaway.');
} else if (APPLY) {
  const res = await col.updateOne({ _id: r._id }, { $set: changes });
  console.log(`\nApplied. matched=${res.matchedCount} modified=${res.modifiedCount}`);
  const after = await col.findOne({ _id: r._id }, { projection: { 'settings.fastOrderMode': 1, 'settings.takeawayEnabled': 1, 'settings.deliveryEnabled': 1 } });
  console.log(`Verified: fastOrderMode=${after.settings.fastOrderMode}  takeawayEnabled=${after.settings.takeawayEnabled}  deliveryEnabled=${after.settings.deliveryEnabled}`);
  console.log('\nStaff must reload the POS — the restaurant record is fetched on mount.');
} else {
  console.log('\nNothing was written. Re-run with --apply to perform the above.');
}

await mongoose.disconnect();
