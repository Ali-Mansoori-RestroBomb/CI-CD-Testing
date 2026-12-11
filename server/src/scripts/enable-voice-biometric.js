/**
 * Arm the Sling voice biometric gate for one restaurant by name.
 *
 *   node src/scripts/enable-voice-biometric.js "<name substring>"          # dry run
 *   node src/scripts/enable-voice-biometric.js "<name substring>" --apply  # write
 *
 * Sets flags.posVoiceBiometric = true. The client then loads the speaker encoder
 * (/wake/speaker_encoder.onnx) and, once voices are enrolled (Settings → Fast POS → Voice
 * unlock), only enrolled voices wake the mic. With zero enrollments the gate stays off and
 * wake is L1-only — never a hard block. Requires posVoice + the wake word already on.
 * Idempotent. Pilot on Sip & Kush ONLY.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const name = process.argv[2];
const apply = process.argv.includes('--apply');
if (!name) {
  console.error('Usage: node src/scripts/enable-voice-biometric.js "<name>" [--apply]');
  process.exit(1);
}
// Honour USE_DEV_DB the same way src/config/db.js does. Without this a script
// run beside `npm run dev` — which sets USE_DEV_DB=1 — silently wrote to PROD
// while everything around it was pointed at the test database.
const useDev = process.env.USE_DEV_DB === '1';
if (useDev && !process.env.MONGODB_URI_DEV) {
  console.error('USE_DEV_DB=1 but MONGODB_URI_DEV is not set — refusing to fall back to prod.');
  process.exit(1);
}
const uri = useDev ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI required (server/.env)'); process.exit(1); }

await mongoose.connect(uri);
console.log(`[db] ${mongoose.connection.name}${useDev ? '  [DEV DB — USE_DEV_DB=1]' : '  *** PRODUCTION ***'}`);
const rx = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
let matches = await Restaurant.find({ name: rx }).select('name flags plan.featureOverrides').lean();

// An exact (case-insensitive) name wins outright — otherwise a store is forever
// ambiguous with a test branch that merely starts with the same words.
const exact = matches.filter((m) => m.name.toLowerCase() === name.toLowerCase());
if (exact.length === 1) matches = exact;

if (!matches.length) { console.log('NOT FOUND matching:', name); await mongoose.disconnect(); process.exit(1); }
if (matches.length > 1) {
  console.log(`Multiple matches (${matches.length}) — refine the name:`);
  matches.forEach((m) => console.log(`  - ${m.name}  | id: ${m._id}`));
  await mongoose.disconnect();
  process.exit(1);
}

const r = matches[0];
console.log(`Found: ${r.name}  | id: ${r._id}`);
console.log(`  current: posVoiceWakeWord = ${r.flags?.posVoiceWakeWord} | posVoiceBiometric = ${r.flags?.posVoiceBiometric}`);
if (!r.flags?.posVoiceWakeWord) {
  console.log('  NOTE: the wake word is not armed — run enable-wakeword.js first (biometric gates the wake).');
}

if (!apply) {
  console.log('\n(dry run — re-run with --apply to set flags.posVoiceBiometric = true)');
} else {
  await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.posVoiceBiometric': true } });
  console.log(`\nAPPLIED: biometric armed for ${r.name}. Enroll a voice in Settings → Fast POS → Voice unlock, then reload.`);
}
await mongoose.disconnect();
