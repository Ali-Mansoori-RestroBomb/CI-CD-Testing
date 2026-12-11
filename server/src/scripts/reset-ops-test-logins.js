/**
 * Set known passwords on the Sip & Kush accounts a manual Operations test pass
 * needs — owner, a manager, a kitchen hand and a cashier.
 *
 * TEST DB ONLY. Refuses without USE_DEV_DB=1 and re-checks the database name
 * after connecting, because the bare MONGODB_URI in this .env points at
 * PRODUCTION. It also refuses to touch any store other than Sip & Kush.
 *
 *   USE_DEV_DB=1 node src/scripts/reset-ops-test-logins.js            # dry run
 *   USE_DEV_DB=1 node src/scripts/reset-ops-test-logins.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { hashPassword } from '../services/auth.service.js';

const apply = process.argv.includes('--apply');
const RID = '69a9a9afd8c7faa0e4f76bf3';           // Sip & Kush
const PASSWORD = 'OpsTest12345!';
// One account per role the test plan actually exercises. Deliberately NOT
// every staff member: a script that rewrites thirteen logins to the same
// password is a bigger blast radius than the test needs.
const STAFF_EMAILS = [
  'priya@demo.com',    // manager  — can build, assign and review
  'rajesh@demo.com',   // kitchen  — the person a task gets assigned TO
  'anita@demo.com',    // cashier  — must NOT see Report or Build
];

if (process.env.USE_DEV_DB !== '1') {
  console.error('Refusing to run without USE_DEV_DB=1 — the bare MONGODB_URI is PRODUCTION.');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI_DEV);
if (mongoose.connection.name !== 'restrobomb_test') {
  console.error(`Refusing: connected to "${mongoose.connection.name}", expected restrobomb_test.`);
  await mongoose.disconnect();
  process.exit(1);
}

const r = await Restaurant.findById(RID).select('name owner.email').lean();
if (!r || !/sip & kush/i.test(r.name)) {
  console.error(`Refusing: ${RID} is "${r?.name}", not Sip & Kush.`);
  await mongoose.disconnect();
  process.exit(1);
}

console.log(`db: ${mongoose.connection.name}   store: ${r.name}   mode: ${apply ? 'APPLY' : 'dry run'}\n`);

const hash = await hashPassword(PASSWORD);
console.log(`owner    ${r.owner?.email}`);
if (apply) await Restaurant.updateOne({ _id: RID }, { $set: { 'owner.passwordHash': hash } });

for (const email of STAFF_EMAILS) {
  const s = await Staff.findOne({ restaurantId: RID, email }).select('name role').lean();
  if (!s) { console.log(`  (skip) ${email} — not on this outlet`); continue; }
  console.log(`${String(s.role).padEnd(8)} ${email}  (${s.name})`);
  if (apply) await Staff.updateOne({ _id: s._id }, { $set: { passwordHash: hash } });
}

console.log(`\npassword for all of the above: ${PASSWORD}`);
if (!apply) console.log('Nothing written. Re-run with --apply.');
await mongoose.disconnect();
