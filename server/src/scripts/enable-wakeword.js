/**
 * Arm the on-device "Suno Chotu" wake word for one restaurant by name.
 *
 *   node src/scripts/enable-wakeword.js "<name substring>"          # dry run
 *   node src/scripts/enable-wakeword.js "<name substring>" --apply  # write
 *
 * Sets flags.posVoiceWakeWord = true. The client then arms the local wake engine when the
 * model asset (/wake/suno_chotu.onnx) is present; otherwise it silently falls back to the
 * send-everything + server detectWake behavior. Requires posVoice already enabled (the mic).
 * Idempotent. Pilot on Sip & Kush ONLY.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const name = process.argv[2];
const apply = process.argv.includes('--apply');
if (!name) {
  console.error('Usage: node src/scripts/enable-wakeword.js "<name>" [--apply]');
  process.exit(1);
}
const uri = process.env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI required (server/.env)'); process.exit(1); }

await mongoose.connect(uri);
const rx = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
const matches = await Restaurant.find({ name: rx })
  .select('name segment plan.featureOverrides flags')
  .lean();

if (!matches.length) { console.log('NOT FOUND matching:', name); await mongoose.disconnect(); process.exit(1); }
if (matches.length > 1) {
  console.log(`Multiple matches (${matches.length}) — refine the name:`);
  matches.forEach((m) => console.log(`  - ${m.name}  | id: ${m._id}`));
  await mongoose.disconnect();
  process.exit(1);
}

const r = matches[0];
console.log(`Found: ${r.name}  | id: ${r._id}`);
console.log(`  current: posVoice = ${r.plan?.featureOverrides?.posVoice} | posVoiceWakeWord = ${r.flags?.posVoiceWakeWord}`);
if (!r.plan?.featureOverrides?.posVoice) {
  console.log('  NOTE: posVoice is not enabled — run enable-posvoice.js first, else there is no mic to gate.');
}

if (!apply) {
  console.log('\n(dry run — re-run with --apply to set flags.posVoiceWakeWord = true)');
} else {
  await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.posVoiceWakeWord': true } });
  console.log(`\nAPPLIED: wake word armed for ${r.name}. Ensure /wake/suno_chotu.onnx is served; reload the app.`);
}
await mongoose.disconnect();
