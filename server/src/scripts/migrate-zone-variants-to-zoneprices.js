/**
 * One-off idempotent migration: legacy AC/Non-AC zone items → new zone-pricing model.
 *
 * Before:  variantType:'zone', priceVariants:[{key:'ac',price:X},{key:'non_ac',price:Y}]
 * After:   price=Y (Non-AC), zonePrices:[{zone:'ac',price:X}], zonePricingMode:'explicit',
 *          priceVariants without ac/non_ac entries (unset if empty), variantType unset.
 *
 * Idempotent: migrated items no longer match the find query (no ac/non_ac priceVariants,
 * no variantType:'zone'), so re-running is a safe no-op.
 *
 * Usage:
 *   MONGODB_URI=<uri> node server/src/scripts/migrate-zone-variants-to-zoneprices.js
 *
 * DO NOT run this script automatically. Review the logged summary before running on prod.
 */
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';

/**
 * Run the migration. Returns { scanned, migrated, skipped }.
 * Uses raw collection operations to bypass Mongoose schema enum validation on the
 * legacy `variantType:'zone'` value that is no longer in the schema enum.
 */
export async function runZoneMigration(extraFilter = {}) {
  // Only items that still look legacy: have variantType:'zone' OR have ac/non_ac priceVariant keys.
  // Already-migrated items have neither, so this query is the idempotency guard.
  // extraFilter (e.g. { restaurantId }) scopes the migration to a subset of restaurants.
  const cursor = MenuItem.collection.find({
    ...extraFilter,
    $or: [
      { variantType: 'zone' },
      { 'priceVariants.key': { $in: ['ac', 'non_ac'] } },
    ],
  });

  let scanned = 0;
  let migrated = 0;
  let skipped = 0;

  for await (const doc of cursor) {
    scanned++;

    const priceVariants = doc.priceVariants || [];
    const acVariant = priceVariants.find((v) => v.key === 'ac');
    const nonAcVariant = priceVariants.find((v) => v.key === 'non_ac');

    // Sanity-check: if somehow already migrated (should not happen given the query),
    // skip to be safe.
    const itemZonePrices = doc.zonePrices || [];
    const alreadyHasAcZone = itemZonePrices.some((z) => z.zone === 'ac');
    const hasLegacyKeys = priceVariants.some((v) => v.key === 'ac' || v.key === 'non_ac');
    if (alreadyHasAcZone && !hasLegacyKeys) {
      skipped++;
      continue;
    }

    // Non-AC price is the item's base price (delivery, no-zone, Non-AC tables).
    const nonAcPrice = nonAcVariant != null ? nonAcVariant.price : doc.price;

    // Guard: ac-only items with no doc.price would produce price:undefined → skip.
    if (nonAcPrice == null) {
      console.warn(`[zone-migration] Skipping item ${doc._id} (${doc.name}): cannot determine base price (no non_ac variant and no doc.price). Add a base price and re-run.`);
      skipped++;
      continue;
    }

    // AC price — null means we cannot set a zone override.
    const acPrice = acVariant != null ? acVariant.price : null;

    // Remove ac/non_ac entries; keep any genuine size variants (none today, but be safe).
    const remainingVariants = priceVariants.filter((v) => v.key !== 'ac' && v.key !== 'non_ac');

    const $set = {
      price: nonAcPrice,
      zonePricingMode: 'explicit',
    };

    if (acPrice != null) {
      $set.zonePrices = [{ zone: 'ac', price: acPrice }];
    }

    // Only $set priceVariants if something remains; otherwise $unset it.
    if (remainingVariants.length > 0) {
      $set.priceVariants = remainingVariants;
    }

    const $unset = {
      variantType: '',
    };
    if (remainingVariants.length === 0) {
      $unset.priceVariants = '';
    }

    await MenuItem.collection.updateOne(
      { _id: doc._id },
      { $set, $unset }
    );
    migrated++;
  }

  const summary = { scanned, migrated, skipped };
  console.log('Zone variant migration complete:');
  console.log(`  Items scanned                : ${summary.scanned}`);
  console.log(`  Items migrated               : ${summary.migrated}`);
  console.log(`  Items skipped (already done) : ${summary.skipped}`);
  return summary;
}

// Direct-run guard — only executes when called from the CLI, not when imported by tests.
if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('Error: MONGODB_URI environment variable is required.');
    process.exit(1);
  }
  await mongoose.connect(uri);
  console.log('Connected to MongoDB. Running zone variant → zonePrices migration...\n');
  const result = await runZoneMigration();
  console.log('\nDone.');
  console.log(`  Scanned  : ${result.scanned}`);
  console.log(`  Migrated : ${result.migrated}`);
  console.log(`  Skipped  : ${result.skipped}`);
  await mongoose.disconnect();
}
