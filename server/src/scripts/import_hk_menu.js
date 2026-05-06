/**
 * Highway Kitchen menu import script.
 *
 * Reads a parsed-spreadsheet JSON (default: ./hk_menu.json next to this file's repo root,
 * override with --json <path>) and reconciles a restaurant's MenuItem collection against it.
 *
 *   node src/scripts/import_hk_menu.js --restaurant <RID>           # dry-run, prints diff
 *   node src/scripts/import_hk_menu.js --restaurant <RID> --apply   # writes
 *
 * Reconciliation:
 *   - Exact (case-insensitive, whitespace-collapsed) name match → UPDATE existing item
 *   - Sheet item not found in DB → CREATE
 *   - DB item not found in sheet → DELETE (and cascade-delete its Recipe)
 *
 * Safety: with --apply, writes a JSON backup of every modified+deleted MenuItem AND its Recipe
 * to ./menu-backup-<rid>-<ts>.json BEFORE any destructive operation.
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Recipe from '../models/Recipe.js';

function parseArgs() {
  const args = { apply: false, json: null, restaurant: null, skipDeletes: false };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') args.apply = true;
    else if (a === '--skip-deletes') args.skipDeletes = true;
    else if (a === '--json') args.json = argv[++i];
    else if (a === '--restaurant') args.restaurant = argv[++i];
  }
  return args;
}

function normalizeName(s) {
  return String(s || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function fmt(n) {
  if (n == null) return '—';
  return `₹${Number(n).toFixed(0)}`;
}

function variantLine(pv) {
  if (!pv || !pv.length) return '';
  return ' [' + pv.map((v) => `${v.label}=${fmt(v.price)}${v.aggregatorPrice != null ? `/${fmt(v.aggregatorPrice)}` : ''}`).join(', ') + ']';
}

async function main() {
  const args = parseArgs();
  if (!args.restaurant) {
    console.error('ERROR: --restaurant <RID> is required');
    process.exit(2);
  }
  const jsonPath = args.json || path.resolve(process.cwd(), 'hk_menu.json');
  if (!fs.existsSync(jsonPath)) {
    console.error(`ERROR: JSON not found at ${jsonPath} (use --json <path> to override)`);
    process.exit(2);
  }

  const sheetItems = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  console.log(`Loaded ${sheetItems.length} items from ${jsonPath}`);

  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    console.error('ERROR: MONGODB_URI not set in env');
    process.exit(2);
  }
  await mongoose.connect(mongoUri);
  console.log('Connected to MongoDB');

  const restaurantObjId = new mongoose.Types.ObjectId(args.restaurant);
  const existingItems = await MenuItem.find({ restaurantId: restaurantObjId }).lean();
  console.log(`Found ${existingItems.length} existing MenuItems for restaurant ${args.restaurant}\n`);

  const existingByKey = new Map();
  for (const ex of existingItems) existingByKey.set(normalizeName(ex.name), ex);

  const sheetByKey = new Map();
  for (const it of sheetItems) sheetByKey.set(normalizeName(it.name), it);

  const toUpdate = []; // {existing, sheet, changes:[]}
  const toCreate = [];
  const toDelete = [];

  for (const it of sheetItems) {
    const key = normalizeName(it.name);
    const ex = existingByKey.get(key);
    if (ex) {
      const changes = [];
      if (Number(ex.price) !== Number(it.price)) changes.push(`price ${ex.price} → ${it.price}`);
      if ((ex.aggregatorPrice ?? null) !== (it.aggregatorPrice ?? null))
        changes.push(`aggPrice ${ex.aggregatorPrice ?? '—'} → ${it.aggregatorPrice ?? '—'}`);
      if (String(ex.category || '') !== String(it.category || ''))
        changes.push(`category "${ex.category}" → "${it.category}"`);
      if (Boolean(ex.isVeg) !== Boolean(it.isVeg))
        changes.push(`isVeg ${ex.isVeg} → ${it.isVeg}`);
      const exPv = JSON.stringify(ex.priceVariants || null);
      const itPvNorm = it.priceVariants
        ? it.priceVariants.map((v) => ({
            key: v.key,
            label: v.label,
            price: v.price,
            ...(it.aggregatorPriceVariants
              ? { aggregatorPrice: it.aggregatorPriceVariants.find((a) => a.key === v.key)?.price ?? undefined }
              : {}),
          }))
        : null;
      if (exPv !== JSON.stringify(itPvNorm)) changes.push('priceVariants changed');
      if (changes.length) toUpdate.push({ existing: ex, sheet: it, changes });
    } else {
      toCreate.push(it);
    }
  }

  for (const ex of existingItems) {
    if (!sheetByKey.has(normalizeName(ex.name))) toDelete.push(ex);
  }

  // Print plan
  console.log('━'.repeat(80));
  console.log(`PLAN: ${toCreate.length} CREATE  /  ${toUpdate.length} UPDATE  /  ${toDelete.length} DELETE`);
  console.log('━'.repeat(80));

  if (toCreate.length) {
    console.log('\n── CREATE ──');
    for (const it of toCreate) {
      console.log(`  + [${it.category}] ${it.name}  ${fmt(it.price)}/${fmt(it.aggregatorPrice)}${variantLine(it.priceVariants)}`);
    }
  }
  if (toUpdate.length) {
    console.log('\n── UPDATE ──');
    for (const u of toUpdate) {
      console.log(`  ~ ${u.existing.name}: ${u.changes.join(', ')}`);
    }
  }
  if (toDelete.length) {
    console.log('\n── DELETE ──');
    for (const ex of toDelete) {
      console.log(`  - [${ex.category}] ${ex.name}  ${fmt(ex.price)}  (id=${ex._id})`);
    }
  }

  if (!args.apply) {
    console.log('\n--- DRY RUN. No changes written. Re-run with --apply to commit.');
    await mongoose.disconnect();
    return;
  }

  // === APPLY ===
  console.log('\n=== APPLYING CHANGES ===');

  // 1. Backup
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.resolve(process.cwd(), `menu-backup-${args.restaurant}-${ts}.json`);
  const deletesActive = !args.skipDeletes;
  const affectedIds = [
    ...toUpdate.map((u) => u.existing._id),
    ...(deletesActive ? toDelete.map((ex) => ex._id) : []),
  ];
  const recipesAffected = affectedIds.length
    ? await Recipe.find({ menuItemId: { $in: affectedIds } }).lean()
    : [];
  const backup = {
    restaurantId: args.restaurant,
    timestamp: ts,
    skipDeletes: args.skipDeletes,
    menuItems: [
      ...toUpdate.map((u) => u.existing),
      ...(deletesActive ? toDelete.map((ex) => ex) : []),
    ],
    recipes: recipesAffected,
  };
  fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2));
  console.log(`  ✓ backup written: ${backupPath} (${backup.menuItems.length} items, ${backup.recipes.length} recipes)`);

  // 2. Updates
  for (const u of toUpdate) {
    const update = {
      category: u.sheet.category,
      price: u.sheet.price,
      isVeg: u.sheet.isVeg,
    };
    if (u.sheet.aggregatorPrice != null) update.aggregatorPrice = u.sheet.aggregatorPrice;
    else update.$unset = { aggregatorPrice: 1 };
    if (u.sheet.priceVariants) {
      update.priceVariants = u.sheet.priceVariants.map((v) => ({
        key: v.key,
        label: v.label,
        price: v.price,
        ...(u.sheet.aggregatorPriceVariants
          ? { aggregatorPrice: u.sheet.aggregatorPriceVariants.find((a) => a.key === v.key)?.price }
          : {}),
      }));
    } else {
      // Clear existing variants if sheet has none
      update.$unset = { ...(update.$unset || {}), priceVariants: 1 };
    }
    const ops = { ...update };
    const unset = ops.$unset; delete ops.$unset;
    await MenuItem.updateOne({ _id: u.existing._id }, { $set: ops, ...(unset ? { $unset: unset } : {}) });
  }
  console.log(`  ✓ updated ${toUpdate.length} items`);

  // 3. Creates
  if (toCreate.length) {
    const docs = toCreate.map((it) => ({
      restaurantId: restaurantObjId,
      category: it.category,
      name: it.name,
      price: it.price,
      ...(it.aggregatorPrice != null ? { aggregatorPrice: it.aggregatorPrice } : {}),
      isVeg: it.isVeg,
      ...(it.priceVariants
        ? {
            priceVariants: it.priceVariants.map((v) => ({
              key: v.key,
              label: v.label,
              price: v.price,
              ...(it.aggregatorPriceVariants
                ? { aggregatorPrice: it.aggregatorPriceVariants.find((a) => a.key === v.key)?.price }
                : {}),
            })),
          }
        : {}),
    }));
    await MenuItem.insertMany(docs);
    console.log(`  ✓ created ${docs.length} items`);
  }

  // 4. Deletes (cascade recipes)
  if (toDelete.length && deletesActive) {
    const deleteIds = toDelete.map((ex) => ex._id);
    const recipeRes = await Recipe.deleteMany({ menuItemId: { $in: deleteIds } });
    const itemRes = await MenuItem.deleteMany({ _id: { $in: deleteIds } });
    console.log(`  ✓ deleted ${itemRes.deletedCount} items + ${recipeRes.deletedCount} cascaded recipes`);
  } else if (toDelete.length && !deletesActive) {
    console.log(`  ⊘ skipped ${toDelete.length} deletes (--skip-deletes)`);
  }

  await mongoose.disconnect();
  console.log('\nDone.');
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
