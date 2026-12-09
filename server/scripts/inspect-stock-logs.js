// server/scripts/inspect-stock-logs.js
// Dump ingredient + StockLog counts for a restaurant, plus earliest/latest log dates.
// Usage: node scripts/inspect-stock-logs.js <restaurantId>
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

import mongoose from 'mongoose';
import Ingredient from '../src/models/Ingredient.js';
import StockLog from '../src/models/StockLog.js';

const restaurantId = process.argv[2];
if (!restaurantId) {
  console.error('Usage: node scripts/inspect-stock-logs.js <restaurantId>');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);

const rid = new mongoose.Types.ObjectId(restaurantId);

const ingredientsCount = await Ingredient.countDocuments({ restaurantId: rid });
const ingredientsWithStock = await Ingredient.countDocuments({ restaurantId: rid, currentStock: { $gt: 0 } });
const logsCount = await StockLog.countDocuments({ restaurantId: rid });
const earliest = await StockLog.findOne({ restaurantId: rid }).sort({ createdAt: 1 }).select('createdAt').lean();
const latest = await StockLog.findOne({ restaurantId: rid }).sort({ createdAt: -1 }).select('createdAt').lean();

const byType = await StockLog.aggregate([
  { $match: { restaurantId: rid } },
  { $group: { _id: '$type', count: { $sum: 1 }, totalQty: { $sum: '$quantity' } } },
]);

console.log('Ingredients:       ', ingredientsCount);
console.log('Ingredients >0 stock:', ingredientsWithStock);
console.log('StockLog rows:     ', logsCount);
console.log('Earliest log:      ', earliest?.createdAt ?? 'none');
console.log('Latest log:        ', latest?.createdAt ?? 'none');
console.log('By type:');
for (const b of byType) console.log(`  ${b._id}: count=${b.count}, totalQty=${b.totalQty}`);

await mongoose.disconnect();
