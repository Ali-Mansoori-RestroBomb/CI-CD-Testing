/**
 * Zaatar — shawarma joint (NON-VEG). Menu add. Account already created via superadmin
 * (owner zaatar@restrobomb.com, pw zaatar@2026, slug zaatar); already activated + 20 spots.
 *
 * 4 categories (same shawarma range priced per wrap type): Khaboos / Rumali / Open Shawarma / Paratha.
 * Khaboos & Paratha share identical item names → existence keyed by name + category.
 *
 *   node src/scripts/onboard-cafe-zaatar.js            # DRY RUN
 *   node src/scripts/onboard-cafe-zaatar.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';

const APPLY = process.argv.includes('--apply');
const OWNER_EMAIL = 'zaatar@restrobomb.com';

// [category, name, price]  (all non-veg)
const MENU = [
  // KHABOOS
  ['Khaboos', 'Regular Shawarma', 80],
  ['Khaboos', 'Only Chicken Shawarma', 90],
  ['Khaboos', 'Chicken Schezwan Shawarma', 100],
  ['Khaboos', 'Extra Chicken Shawarma', 100],
  ['Khaboos', 'Cheese Shawarma', 100],
  ['Khaboos', 'Green Spicy Shawarma', 100],
  ['Khaboos', 'Garlic Shawarma (No Spicy)', 110],
  ['Khaboos', 'Hot & Spicy Shawarma', 110],
  ['Khaboos', 'Arabic Shawarma', 110],
  ['Khaboos', 'Special Shawarma', 110],
  ['Khaboos', 'Garlic With Cheese (No Spicy)', 110],
  ['Khaboos', 'Peri Peri Shawarma', 130],
  ['Khaboos', 'Berbeque Shawarma', 130],
  ['Khaboos', 'King Shawarma (With Cheese)', 140],
  ['Khaboos', 'Hot & Spicy With Cheese', 140],
  ['Khaboos', 'Peri Peri With Cheese', 140],
  ['Khaboos', 'Malai Shawarma', 140],
  ['Khaboos', 'Malai Cheese Shawarma', 140],

  // RUMALI
  ['Rumali', 'Rumali Regular', 100],
  ['Rumali', 'Schezwan Spicy', 100],
  ['Rumali', 'Rumali Green Spicy', 110],
  ['Rumali', 'Rumali Container', 120],
  ['Rumali', 'Peri Peri (With Cheese)', 120],
  ['Rumali', 'Rumali With Cheese Regular', 130],
  ['Rumali', 'Hot & Spicy', 130],
  ['Rumali', 'Extra Chicken Rumali', 140],
  ['Rumali', 'Peri Peri Rumali', 140],
  ['Rumali', 'King Rumali (With Cheese)', 170],

  // OPEN SHAWARMA
  ['Open Shawarma', 'Chicken Salad', 130],
  ['Open Shawarma', 'Open Chicken', 130],
  ['Open Shawarma', 'Open Chicken (With Cheese)', 150],
  ['Open Shawarma', 'Maxican Shawarma', 150],
  ['Open Shawarma', 'Open Shawarma With 2 Khaboos', 160],
  ['Open Shawarma', 'Open Shawarma With 2 Rumali', 170],
  ['Open Shawarma', 'Open Shawarma With 4 Khaboos', 300],
  ['Open Shawarma', 'Full Open Shawarma With 4 Rumali', 340],

  // PARATHA
  ['Paratha', 'Regular Shawarma', 140],
  ['Paratha', 'Chicken Schezwan Shawarma', 140],
  ['Paratha', 'Extra Chicken Shawarma', 150],
  ['Paratha', 'Cheese Shawarma', 160],
  ['Paratha', 'Green Spicy Shawarma', 140],
  ['Paratha', 'Garlic Shawarma (No Spicy)', 140],
  ['Paratha', 'Hot & Spicy Shawarma', 140],
  ['Paratha', 'Arabic Shawarma', 140],
  ['Paratha', 'King Shawarma (With Cheese)', 160],
  ['Paratha', 'Only Chicken Shawarma', 140],
  ['Paratha', 'Special Shawarma', 140],
  ['Paratha', 'Peri Peri Shawarma', 160],
  ['Paratha', 'Peri Peri With Cheese', 140],
  ['Paratha', 'Berbeque Shawarma', 140],
  ['Paratha', 'Garlic With Cheese (No Spicy)', 150],
  ['Paratha', 'Malai Shawarma', 140],
  ['Paratha', 'Malai Cheese Shawarma', 160],
];

const spiceFor = (n) => /hot & spicy/i.test(n) ? 'hot' : /peri peri|schezwan|green spicy/i.test(n) ? 'medium' : 'none';

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const r = await Restaurant.findOne({ 'owner.email': OWNER_EMAIL });
  if (!r) { console.error('Restaurant not found'); process.exit(1); }
  const rid = r._id;

  console.log(`\n🌯 Zaatar menu  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}  (${r.name}, active=${r.plan?.isActive})\n`);
  let added = 0, skipped = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const [category, name, price] = MENU[i];
    byCat[category] = (byCat[category] || 0) + 1;
    const exists = await MenuItem.findOne({ restaurantId: rid, name, category }).lean();
    if (exists) { skipped++; continue; }
    if (APPLY) await MenuItem.create({ restaurantId: rid, category, name, price, isVeg: false,
      spiceLevel: spiceFor(name), isAvailable: true, sortOrder: i, courseOrder: 5 });
    added++;
  }
  for (const [c, n] of Object.entries(byCat)) console.log(`  ${c.padEnd(16)} ${n}`);
  console.log(`  → ${added} ${APPLY ? 'created' : 'to add'} / ${skipped} existing / ${MENU.length} total`);
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  else console.log('\n✓ DONE — https://zaatar.restrobomb.com');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
