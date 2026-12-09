/**
 * RADHE DESSERTS packaging — inventory items + auto-deduct PackagingRules.
 *
 * Packaging (all isPackaging, unit 'piece'):
 *   Small Bowl, Medium Bowl, Plate, Waffle Plate
 *
 * Rules (dish scope, qty 1 each):
 *   Bowl Cake  → Small variant → Small Bowl ; Medium variant → Medium Bowl   (variantMatch)
 *   Bomboloni  → Plate (both dine-in & delivery)                              (no condition)
 *   Waffles    → dine_in → Waffle Plate ; delivery → Small Bowl               (orderTypeMatch)
 *
 * The variantMatch / orderTypeMatch conditions require the extended packaging
 * engine (feat/packaging-variant-channel). Until that is DEPLOYED, rules are
 * created active:false so the current engine cannot over-deduct. After deploy,
 * run with --activate.
 *
 *   node src/scripts/setup-radhe-packaging.js            # DRY RUN
 *   node src/scripts/setup-radhe-packaging.js --apply    # create ingredients + INACTIVE rules
 *   node src/scripts/setup-radhe-packaging.js --activate # (post-deploy) flip rules active
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Ingredient from '../models/Ingredient.js';
import MenuItem from '../models/MenuItem.js';
import PackagingRule from '../models/PackagingRule.js';

const APPLY = process.argv.includes('--apply');
const ACTIVATE = process.argv.includes('--activate');
const RID = '6a68556f49b858308010ff93';

const PACKAGING = ['Small Bowl', 'Medium Bowl', 'Plate', 'Waffle Plate'];

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const rid = new mongoose.Types.ObjectId(RID);
  console.log(`\n📦 Radhe packaging  ${ACTIVATE ? '[ACTIVATE]' : APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}\n`);

  // ── ACTIVATE mode: flip our rules active (post-deploy) ──
  if (ACTIVATE) {
    const ings = await Ingredient.find({ restaurantId: rid, name: { $in: PACKAGING } }).lean();
    const ingIds = ings.map((i) => String(i._id));
    const res = await PackagingRule.updateMany(
      { restaurantId: rid, active: false, 'items.ingredientId': { $in: ings.map((i) => i._id) } },
      { $set: { active: true } },
    );
    console.log(`  ✓ activated ${res.modifiedCount} packaging rules (ingredients: ${ingIds.length})`);
    await mongoose.disconnect(); process.exit(0);
  }

  // 1. Packaging ingredients (upsert by name)
  console.log('━━ 1. Packaging ingredients ━━');
  const ingId = {};
  for (const name of PACKAGING) {
    let ing = await Ingredient.findOne({ restaurantId: rid, name });
    if (ing) { console.log(`  SKIP  ${name} (exists)`); ingId[name] = ing._id; continue; }
    if (APPLY) {
      ing = await Ingredient.create({ restaurantId: rid, name, unit: 'piece', category: 'Packaging',
        isPackaging: true, currentStock: 0, minimumStock: 0, costPerUnit: 0, isActive: true });
      ingId[name] = ing._id;
    }
    console.log(`  ADD   ${name}`);
  }

  // 2. Resolve menu items in the 3 categories
  const items = await MenuItem.find({ restaurantId: rid, category: { $in: ['Bowl Cake', 'Bomboloni', 'Waffles'] } }).lean();
  const byCat = (c) => items.filter((i) => i.category === c);
  console.log(`\n━━ 2. Rules (from ${items.length} menu items) ━━`);

  // rule spec builder
  const specs = [];
  for (const it of byCat('Bowl Cake')) {
    specs.push({ name: `Pkg: ${it.name} (Small)`, match: String(it._id), variantMatch: 'small', ing: 'Small Bowl' });
    specs.push({ name: `Pkg: ${it.name} (Medium)`, match: String(it._id), variantMatch: 'medium', ing: 'Medium Bowl' });
  }
  for (const it of byCat('Bomboloni')) {
    specs.push({ name: `Pkg: ${it.name}`, match: String(it._id), ing: 'Plate' });
  }
  for (const it of byCat('Waffles')) {
    specs.push({ name: `Pkg: ${it.name} (Dine-in)`, match: String(it._id), orderTypeMatch: 'dine_in', ing: 'Waffle Plate' });
    specs.push({ name: `Pkg: ${it.name} (Delivery)`, match: String(it._id), orderTypeMatch: 'delivery', ing: 'Small Bowl' });
  }

  let created = 0, skipped = 0;
  const cnt = {};
  for (const s of specs) {
    const q = { restaurantId: rid, scope: 'dish', match: s.match,
      variantMatch: s.variantMatch ?? null, orderTypeMatch: s.orderTypeMatch ?? null };
    const exists = await PackagingRule.findOne(q).lean();
    if (exists) { skipped++; continue; }
    cnt[s.ing] = (cnt[s.ing] || 0) + 1;
    if (APPLY) {
      await PackagingRule.create({ ...q, name: s.name, items: [{ ingredientId: ingId[s.ing], quantity: 1 }], active: false });
    }
    created++;
  }
  console.log(`  Bowl Cake  : ${byCat('Bowl Cake').length} items × 2 (small/medium bowl)`);
  console.log(`  Bomboloni  : ${byCat('Bomboloni').length} items × 1 (plate)`);
  console.log(`  Waffles    : ${byCat('Waffles').length} items × 2 (dine-in plate / delivery bowl)`);
  console.log(`  → ${created} ${APPLY ? 'created (active:false)' : 'to create'} / ${skipped} existing / ${specs.length} total`);

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  if (APPLY) {
    console.log('✓ Ingredients + rules staged. Rules are INACTIVE.');
    console.log('  After deploying feat/packaging-variant-channel, run:');
    console.log('    node src/scripts/setup-radhe-packaging.js --activate');
  } else if (!ACTIVATE) {
    console.log('DRY RUN. Re-run with --apply. Rules created inactive (safe pre-deploy).');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect(); process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
