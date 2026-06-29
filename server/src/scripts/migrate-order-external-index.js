/**
 * One-time migration: rebuild the orders compound index
 *   { restaurantId, externalVendor, externalOrderId }
 * from `sparse: true` → `partialFilterExpression: { externalOrderId: { $type: 'string' } }`.
 *
 * Idempotent — safe to re-run if the index is already correct or missing entirely.
 *
 * Why needed:
 *   Mongoose cannot alter an existing index whose key pattern already exists with
 *   different options — MongoDB throws IndexOptionsConflict (code 85) and leaves the
 *   OLD sparse index in place.  This script drops the old form first, then calls
 *   Order.syncIndexes() so Mongoose creates the correct partial index from the schema.
 *
 * Run:
 *   cd server && node src/scripts/migrate-order-external-index.js
 *
 * Safety: not safe for concurrent execution.  Run from a single process with writes
 * paused or during a maintenance window — the window between drop and recreate is a
 * few milliseconds on a healthy Atlas cluster (online index build).
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import Order from '../models/Order.js';

const INDEX_NAME = 'restaurantId_1_externalVendor_1_externalOrderId_1';

export async function runMigration() {
  const collection = mongoose.connection.collection('orders');

  // List all indexes on the orders collection.
  const indexes = await collection.indexes();
  const existing = indexes.find((idx) => idx.name === INDEX_NAME);

  if (!existing) {
    console.log(`[migrate-order-external-index] Index "${INDEX_NAME}" not found — nothing to drop.`);
  } else if (existing.sparse === true) {
    // Old form: sparse:true — must drop before recreating with partialFilterExpression.
    console.log(`[migrate-order-external-index] Found old sparse index "${INDEX_NAME}" — dropping…`);
    await collection.dropIndex(INDEX_NAME);
    console.log(`[migrate-order-external-index] Dropped.`);
  } else if (existing.partialFilterExpression) {
    // Already the new partial form — nothing to do.
    console.log(
      `[migrate-order-external-index] Index "${INDEX_NAME}" already has partialFilterExpression — no action needed.`
    );
    return { action: 'already_correct' };
  } else {
    // Unexpected form — log and bail so operator can investigate.
    console.warn(
      `[migrate-order-external-index] WARNING: index "${INDEX_NAME}" has unexpected spec:`,
      JSON.stringify(existing, null, 2)
    );
    console.warn(`[migrate-order-external-index] Skipping recreate — investigate manually.`);
    return { action: 'unexpected_spec', spec: existing };
  }

  // (Re)create the index from the schema definition.
  console.log(`[migrate-order-external-index] Running Order.syncIndexes() to create correct partial index…`);
  await Order.syncIndexes();
  console.log(`[migrate-order-external-index] Done — partial index created.`);
  return { action: 'recreated' };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('[migrate-order-external-index] MONGODB_URI is required');
    process.exit(1);
  }
  await mongoose.connect(uri);
  const result = await runMigration();
  console.log('[migrate-order-external-index] Result:', JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}
