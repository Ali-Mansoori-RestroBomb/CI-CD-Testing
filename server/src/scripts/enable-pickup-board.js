// Enable the POS ⇄ Pickup-board switch (flags.pickupBoard) for one restaurant.
// Usage: node src/scripts/enable-pickup-board.js <slug-or-id> [--off]
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const arg = process.argv[2];
const off = process.argv.includes('--off');
if (!arg) {
  console.error('Usage: node src/scripts/enable-pickup-board.js <slug-or-id> [--off]');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);
const query = mongoose.isValidObjectId(arg) ? { _id: arg } : { slug: arg };
const r = await Restaurant.findOneAndUpdate(
  query,
  { $set: { 'flags.pickupBoard': !off } },
  { new: true }
).select('name slug flags.pickupBoard');
if (!r) {
  console.error(`No restaurant matched ${JSON.stringify(query)}`);
  process.exit(1);
}
console.log(`${r.name} (${r.slug}) — flags.pickupBoard = ${r.flags.pickupBoard}`);
await mongoose.disconnect();
