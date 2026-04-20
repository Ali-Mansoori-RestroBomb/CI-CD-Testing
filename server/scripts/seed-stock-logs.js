// server/scripts/seed-stock-logs.js
// Seed synthetic StockLog entries for a restaurant across the last ~6 months so
// the Stock Report has realistic variance per period.
//
// Does NOT modify Ingredient.currentStock — the unified controller derives the
// opening balance backward from currentStock, so seeded deltas just show up as
// historical movement.
//
// Usage: node scripts/seed-stock-logs.js <restaurantId> [--months=6] [--wipe]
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
  console.error('Usage: node scripts/seed-stock-logs.js <restaurantId> [--months=6] [--wipe]');
  process.exit(1);
}
const monthsArg = process.argv.find((a) => a.startsWith('--months='));
const MONTHS = monthsArg ? parseInt(monthsArg.split('=')[1], 10) : 6;
const WIPE = process.argv.includes('--wipe');

const rand = (min, max) => Math.random() * (max - min) + min;
const randInt = (min, max) => Math.floor(rand(min, max + 1));
const round2 = (n) => Math.round(n * 100) / 100;

// Quantity ranges per unit — purchase (received in one go) vs consumption (per entry).
const RANGES = {
  kg:    { purchase: [5, 25],     consume: [0.3, 2],    waste: [0.1, 0.5] },
  g:     { purchase: [500, 5000], consume: [30, 250],   waste: [10, 80] },
  litre: { purchase: [5, 20],     consume: [0.3, 1.5],  waste: [0.1, 0.4] },
  ml:    { purchase: [500, 3000], consume: [30, 200],   waste: [10, 60] },
  piece: { purchase: [10, 50],    consume: [1, 4],      waste: [1, 2] },
  dozen: { purchase: [2, 8],      consume: [0.2, 1],    waste: [0.1, 0.3] },
  bunch: { purchase: [5, 15],     consume: [0.5, 2],    waste: [0.2, 0.5] },
  pack:  { purchase: [5, 20],     consume: [0.5, 2],    waste: [0.2, 0.5] },
};

// Random timestamp within [start, end) — realistic working hours 08:00-22:00 IST.
function randomTs(start, end) {
  const t = rand(start.getTime(), end.getTime());
  const d = new Date(t);
  d.setUTCHours(randInt(2, 16), randInt(0, 59), randInt(0, 59), 0); // 02:30-16:59 UTC ≈ 08-22 IST
  return d;
}

function monthRange(monthsAgo) {
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo + 1, 1));
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1));
  // Clamp end to now for the current month.
  return { start, end: end > now ? now : end };
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const rid = new mongoose.Types.ObjectId(restaurantId);

  if (WIPE) {
    const res = await StockLog.deleteMany({ restaurantId: rid });
    console.log(`Wiped ${res.deletedCount} existing stock logs`);
  }

  const ingredients = await Ingredient.find({ restaurantId: rid }).lean();
  if (!ingredients.length) {
    console.error('No ingredients found for that restaurant');
    await mongoose.disconnect();
    process.exit(1);
  }
  console.log(`Seeding ${MONTHS} months of logs for ${ingredients.length} ingredients...`);

  const docs = [];
  for (const ing of ingredients) {
    const r = RANGES[ing.unit] || RANGES.piece;
    for (let m = MONTHS - 1; m >= 0; m--) {
      const { start, end } = monthRange(m);
      if (start >= end) continue;

      // 1-2 purchases per month
      const nPurchases = randInt(1, 2);
      for (let i = 0; i < nPurchases; i++) {
        const qty = round2(rand(r.purchase[0], r.purchase[1]));
        docs.push({
          restaurantId: rid,
          ingredientId: ing._id,
          type: 'purchase',
          quantity: qty,
          unit: ing.unit,
          referenceType: 'purchase_order',
          note: 'Seeded purchase',
          createdAt: randomTs(start, end),
          updatedAt: randomTs(start, end),
        });
      }

      // 8-14 consumption entries per month (negative)
      const nConsume = randInt(8, 14);
      for (let i = 0; i < nConsume; i++) {
        const qty = round2(rand(r.consume[0], r.consume[1]));
        docs.push({
          restaurantId: rid,
          ingredientId: ing._id,
          type: 'consumption',
          quantity: -qty,
          unit: ing.unit,
          referenceType: 'order',
          note: 'Seeded consumption',
          createdAt: randomTs(start, end),
          updatedAt: randomTs(start, end),
        });
      }

      // ~30% chance of waste entry per month
      if (Math.random() < 0.3) {
        const qty = round2(rand(r.waste[0], r.waste[1]));
        docs.push({
          restaurantId: rid,
          ingredientId: ing._id,
          type: 'waste',
          quantity: -qty,
          unit: ing.unit,
          referenceType: 'waste_log',
          note: 'Seeded spoilage',
          createdAt: randomTs(start, end),
          updatedAt: randomTs(start, end),
        });
      }

      // ~15% chance of small adjustment (stock take correction)
      if (Math.random() < 0.15) {
        const qty = round2(rand(-r.consume[1], r.consume[1]));
        if (qty !== 0) {
          docs.push({
            restaurantId: rid,
            ingredientId: ing._id,
            type: 'adjustment',
            quantity: qty,
            unit: ing.unit,
            referenceType: 'stock_take',
            note: 'Seeded stock take adjustment',
            createdAt: randomTs(start, end),
            updatedAt: randomTs(start, end),
          });
        }
      }
    }
  }

  // Use the collection directly so mongoose does not overwrite createdAt.
  const res = await StockLog.collection.insertMany(docs);
  console.log(`Inserted ${res.insertedCount} stock log rows`);

  const byType = await StockLog.aggregate([
    { $match: { restaurantId: rid } },
    { $group: { _id: '$type', count: { $sum: 1 } } },
  ]);
  console.log('By type:');
  for (const b of byType) console.log(`  ${b._id}: ${b.count}`);

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  try { await mongoose.disconnect(); } catch {}
  process.exit(1);
});
