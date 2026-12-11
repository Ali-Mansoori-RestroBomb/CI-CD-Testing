// One-off: turn on Fast POS "Send Bill" (settings.fastPos.billOnRequest) for
// Jalaram Kathiyawadi. Off by default for every other restaurant.
//   node src/scripts/set-jk-bill-on-request.mjs           (dry run)
//   node src/scripts/set-jk-bill-on-request.mjs --apply
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const RESTAURANT_ID = '6a01ac8535155700d6263123';

const apply = process.argv.includes('--apply');
const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
await mongoose.connect(uri);

const r = await Restaurant.findById(RESTAURANT_ID).select('name settings.fastPos').lean();
if (!r) { console.log('no match'); await mongoose.disconnect(); process.exit(1); }

console.log(`db:${mongoose.connection.name}  ${r.name} (${r._id})`);
console.log('current settings.fastPos.billOnRequest:', JSON.stringify(r.settings?.fastPos?.billOnRequest ?? false), '-> true');

if (!apply) {
  console.log('\nDry run. Re-run with --apply to write.');
  await mongoose.disconnect();
  process.exit(0);
}

await Restaurant.updateOne({ _id: RESTAURANT_ID }, { $set: { 'settings.fastPos.billOnRequest': true } });
console.log('\nApplied.');
await mongoose.disconnect();
