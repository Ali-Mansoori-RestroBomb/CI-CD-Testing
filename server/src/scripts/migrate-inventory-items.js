/**
 * migrate-inventory-items.js
 *
 * Idempotent migration for the Ingredient Items model extension:
 *
 *  1. Backfills kind:'bought' on every Ingredient that lacks a `kind` field.
 *     This step ALWAYS runs.
 *
 *  2. (Opt-in only) For each Preparation, upserts a Made Ingredient (kind:'made')
 *     keyed by { restaurantId, name }.  Skips if a made ingredient with that name
 *     already exists for the restaurant.  Builds and returns a
 *     preparationId→ingredientId map so downstream tasks can remap references
 *     without a second scan.
 *
 *     NOTE: The modifier-option preparationId remap (spec §2d step 3) is NOT yet
 *     implemented. Folding Preparations without remapping modifier references
 *     creates a Made copy alongside the still-live Preparation, risking two
 *     parallel sources of truth for the same item. The fold is therefore
 *     opt-in (pass { foldPreparations: true }) and should only be enabled once
 *     the modifier remap is built and tested.
 *
 * Export `runMigration(db, opts)` for programmatic use (e.g. tests).
 * The auto-run block at the bottom is guarded so importing this file in a test
 * does NOT trigger a DB connection.
 *
 * Standalone usage:
 *   node -r dotenv/config src/scripts/migrate-inventory-items.js \
 *     --env-file=.env
 *
 * Add --fold-preparations to also fold Preparations → Made Ingredients:
 *   MONGODB_URI=mongodb://... node src/scripts/migrate-inventory-items.js \
 *     --fold-preparations
 */
import mongoose from 'mongoose';
import Ingredient from '../models/Ingredient.js';
import Preparation from '../models/Preparation.js';

/**
 * @param {import('mongoose').Connection['db']} [db]
 *   Optional: pass `mongoose.connection.db` in tests (connection already open).
 *   Ignored at runtime; mongoose.connection is used directly.
 * @param {{ foldPreparations?: boolean }} [opts]
 *   foldPreparations: when true, folds each Preparation into a Made Ingredient.
 *   Defaults to false — see module header for why.
 *
 * @returns {Promise<Record<string, mongoose.Types.ObjectId>>}
 *   Map of preparationId (string) → ingredientId (ObjectId) for all preps
 *   processed.  Empty when foldPreparations is false (the default).
 */
export async function runMigration(_db, opts = {}) {
  const { foldPreparations = false } = opts;

  // ── Step 1: backfill kind:'bought' on ingredients missing the field ────────
  const backfillResult = await Ingredient.updateMany(
    { kind: { $exists: false } },
    { $set: { kind: 'bought' } },
  );

  console.log(`[migrate-inventory-items] kind backfill: ${backfillResult.modifiedCount} updated`);

  // ── Step 2 (opt-in): fold each Preparation → Made Ingredient ──────────────
  /** @type {Record<string, mongoose.Types.ObjectId>} */
  const prepToIngMap = {};

  if (!foldPreparations) {
    console.log(
      '[migrate-inventory-items] preparation fold SKIPPED (pass --fold-preparations to enable)',
    );
    return prepToIngMap;
  }

  const preps = await Preparation.find({}).lean();

  let created = 0;
  let skipped = 0;

  for (const prep of preps) {
    const rid = prep.restaurantId;
    const name = prep.name;

    // Check if a made ingredient with this name already exists for this restaurant
    const existing = await Ingredient.findOne({
      restaurantId: rid,
      name,
      kind: 'made',
    })
      .select('_id')
      .lean();

    if (existing) {
      prepToIngMap[prep._id.toString()] = existing._id;
      skipped++;
      continue;
    }

    // Map preparation.ingredients → productionRecipe.components
    const components = (prep.ingredients || []).map((ri) => ({
      ingredientId: ri.ingredientId,
      quantity: ri.quantity,
    }));

    const madeIng = await Ingredient.create({
      restaurantId: rid,
      name,
      // Preparations don't carry a yield unit; default to 'unit'.
      // Future enhancement: add yieldUnit to Preparation schema.
      unit: 'unit',
      kind: 'made',
      currentStock: 0,
      costPerUnit: prep.calculatedCost || 0,
      productionRecipe: {
        components,
        batchYield: prep.yield || 1,
      },
    });

    prepToIngMap[prep._id.toString()] = madeIng._id;
    created++;
  }

  console.log(
    `[migrate-inventory-items] preparations folded: ${created} created, ${skipped} already existed`,
  );

  return prepToIngMap;
}

// ── Standalone entry-point guard ───────────────────────────────────────────
// Only auto-runs when executed directly (`node migrate-inventory-items.js`),
// NOT when imported as a module (e.g. from tests).
if (import.meta.url === `file://${process.argv[1]}`) {
  // Load .env from server/ directory if present
  try {
    const { config } = await import('dotenv');
    config();
  } catch {
    // dotenv is optional; env may already be set
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('[migrate-inventory-items] MONGODB_URI is required');
    process.exit(1);
  }

  // dns result order workaround for Atlas SRV on Node 18+
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  console.log('[migrate-inventory-items] Connected to MongoDB');

  try {
    const foldPreparations = process.argv.includes('--fold-preparations');
    const map = await runMigration(mongoose.connection.db, { foldPreparations });
    const entries = Object.entries(map);
    console.log(
      `[migrate-inventory-items] Done. Mapped ${entries.length} preparation(s):`,
    );
    for (const [pid, iid] of entries) {
      console.log(`  Preparation ${pid} → Ingredient ${iid}`);
    }
  } finally {
    await mongoose.disconnect();
    console.log('[migrate-inventory-items] Disconnected');
  }
}
