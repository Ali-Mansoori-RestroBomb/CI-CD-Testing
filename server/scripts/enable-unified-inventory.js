// server/scripts/enable-unified-inventory.js
// Enable unified-inventory flags (Phase A backend + Phase D UI) for a single restaurant.
// Usage: node scripts/enable-unified-inventory.js <restaurantId>
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

import mongoose from 'mongoose';
import Restaurant from '../src/models/Restaurant.js';

const restaurantId = process.argv[2];
if (!restaurantId) {
  console.error('Usage: node scripts/enable-unified-inventory.js <restaurantId>');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);

const before = await Restaurant.findById(restaurantId).select('name flags isTestStore').lean();
if (!before) {
  console.error(`Restaurant ${restaurantId} not found`);
  await mongoose.disconnect();
  process.exit(1);
}

console.log('Before:', {
  id: restaurantId,
  name: before.name,
  isTestStore: before.isTestStore,
  flags: before.flags ?? {},
});

const result = await Restaurant.updateOne(
  { _id: restaurantId },
  { $set: { 'flags.unifiedInventory': true, 'flags.unifiedInventoryPage': true } }
);

const after = await Restaurant.findById(restaurantId).select('flags').lean();
console.log('After:', after.flags);
console.log(`Matched ${result.matchedCount}, modified ${result.modifiedCount}`);

await mongoose.disconnect();
