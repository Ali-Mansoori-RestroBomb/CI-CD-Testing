/**
 * Backfill settings.serviceModel for restaurants that predate the field:
 * derive `mode` (+ presentation defaults) from `segment`. Idempotent — stores
 * that already have a serviceModel.mode are skipped.
 * Run once: `MONGOMS_ARCH=... node src/scripts/migrate-service-model.js`
 */
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import { deriveServiceModel } from '../utils/serviceModel.js';

export async function runMigration() {
  const cursor = Restaurant.find({ 'settings.serviceModel.mode': { $exists: false } }).select('segment').lean().cursor();
  let migrated = 0;
  for (let doc = await cursor.next(); doc != null; doc = await cursor.next()) {
    await Restaurant.collection.updateOne(
      { _id: doc._id },
      { $set: { 'settings.serviceModel': deriveServiceModel(doc.segment) } }
    );
    migrated += 1;
  }
  return { migrated };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(uri);
  const result = await runMigration();
  console.log('Migration complete:', JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}
