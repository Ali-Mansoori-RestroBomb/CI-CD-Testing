/**
 * Warm KitchenStat from historical completed orders (predictive-ETA learning history).
 * Idempotent-ish: re-running folds more samples into the running average.
 *
 * Usage: cd server && node --env-file=.env src/scripts/backfill-prep-stats.js <restaurantId> [days=14]
 */
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import prepStats from '../services/kitchen/prepStats.instance.js';
import { runBackfill } from '../services/kitchen/backfillPrepStats.js';

const restaurantId = process.argv[2];
const days = Number(process.argv[3] || 14);

if (!restaurantId) {
  console.error('Usage: node --env-file=.env src/scripts/backfill-prep-stats.js <restaurantId> [days=14]');
  process.exit(1);
}
const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI not set');
  process.exit(1);
}

await mongoose.connect(uri);
try {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const orders = await Order.find({
    restaurantId,
    preparingAt: { $exists: true, $ne: null },
    readyAt: { $exists: true, $ne: null },
    createdAt: { $gte: since },
  })
    .select('items preparingAt readyAt')
    .lean();

  const menuRows = await MenuItem.find({ restaurantId }).select('prepTime').lean();
  const seedMap = new Map(menuRows.map((m) => [String(m._id), (m.prepTime != null ? m.prepTime : 10) * 60]));
  const seedSecFor = (id) => seedMap.get(String(id)) ?? 600;

  const res = await runBackfill({
    restaurantId,
    orders,
    seedSecFor,
    record: (rid, order, actualSec, seed) => prepStats.recordOrderCompletion(rid, order, actualSec, seed),
  });

  console.log(
    `[backfill] restaurant ${restaurantId}: ${orders.length} candidate order(s), recorded ${res.recorded}, skipped ${res.skipped} (last ${days}d)`
  );
} finally {
  await mongoose.disconnect();
}
