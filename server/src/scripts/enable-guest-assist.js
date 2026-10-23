/**
 * Switch F6 guest-assist on (or off) for one restaurant — in restrobomb_test ONLY.
 *
 *   USE_DEV_DB=1 node src/scripts/enable-guest-assist.js "<name>"            # dry run
 *   USE_DEV_DB=1 node src/scripts/enable-guest-assist.js "<name>" --apply    # on
 *   USE_DEV_DB=1 node src/scripts/enable-guest-assist.js "<name>" --apply --off
 *
 * Refuses without USE_DEV_DB=1 and refuses any database but restrobomb_test:
 * guest listening may not run in a real service until the DPDP notice at the
 * table exists.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import { assertTestDatabase } from '../services/voice/guest/testDbGuard.js';

const name = process.argv[2];
const apply = process.argv.includes('--apply');
const off = process.argv.includes('--off');
if (!name || name.startsWith('--')) {
  console.error('Usage: USE_DEV_DB=1 node src/scripts/enable-guest-assist.js "<name>" [--apply] [--off]');
  process.exit(1);
}
try {
  assertTestDatabase({ env: process.env });
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
if (!process.env.MONGODB_URI_DEV) {
  console.error('USE_DEV_DB=1 but MONGODB_URI_DEV is not set — refusing to fall back to prod.');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI_DEV);
try {
  assertTestDatabase({ env: process.env, dbName: mongoose.connection.name });
} catch (err) {
  console.error(err.message);
  await mongoose.disconnect();
  process.exit(1);
}
console.log(`[db] ${mongoose.connection.name}  [TEST DB]`);

const rx = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
let matches = await Restaurant.find({ name: rx }).select('name flags.posVoiceGuestAssist').lean();
const exact = matches.filter((m) => m.name.toLowerCase() === name.toLowerCase());
if (exact.length === 1) matches = exact;
if (matches.length !== 1) {
  console.log(matches.length ? `Multiple matches (${matches.length}) — refine the name:` : `NOT FOUND matching: ${name}`);
  matches.forEach((m) => console.log(`  - ${m.name}  | id: ${m._id}`));
  await mongoose.disconnect();
  process.exit(1);
}
const r = matches[0];
console.log(`Found: ${r.name}  | id: ${r._id}  | posVoiceGuestAssist = ${r.flags?.posVoiceGuestAssist === true}`);
if (!apply) {
  console.log(`\n(dry run — re-run with --apply to set posVoiceGuestAssist = ${!off})`);
} else {
  await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.posVoiceGuestAssist': !off } });
  console.log(`\nAPPLIED: posVoiceGuestAssist = ${!off} for ${r.name}.`);
}
await mongoose.disconnect();
