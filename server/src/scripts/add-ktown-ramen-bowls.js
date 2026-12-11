/**
 * K-Town — add the three Ramen Bowls (new category), from K-TOWN_Ramen_Menu_300Rs.pdf.
 *
 * All three are ₹300 and the menu marks the range 100% VEG. New category "Ramen Bowls";
 * K-Town has no ramen bowl today (only "Hot Ramen Dog", a corn dog).
 *
 * Mirrors the shape of existing K-Town items: isVeg, spiceLevel, prepTime, availabilityMode
 * 'auto', courseOrder 3 (mains — a bowl is a main, unlike the momo/dim-sum sides on 5), and
 * the same "Type → JAIN (+₹20)" modifier group the momo/dim-sum items carry.
 *
 * Idempotent: matches on (restaurantId, name) and skips anything already there.
 *
 * Dry run:  node src/scripts/add-ktown-ramen-bowls.js
 * Apply:    node src/scripts/add-ktown-ramen-bowls.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';

const APPLY = process.argv.includes('--apply');
const CATEGORY = 'Ramen Bowls';

/** Same shape as the existing momo/dim-sum items, so the add-on behaves identically. */
const JAIN_GROUP = {
  id: 'jain-type',
  name: 'Type',
  required: false,
  min: 0,
  max: 1,
  options: [{ id: 'jain', label: 'JAIN', priceAdjust: 20 }],
};

const ITEMS = [
  {
    name: 'Tokyo Ramen Bowl',
    price: 300,
    description: 'A classic Japanese style ramen with light savory broth, veggies, corn, nori, spring onions & paneer.',
    spiceLevel: 'none',
  },
  {
    // poster prints "CREAME" — a design typo; the live name customers see is corrected.
    name: 'Creamy Ramen Bowl',
    price: 300,
    description: 'Rich, creamy & comforting ramen with veggies, mushrooms, baby corn, paneer & a hint of garlic.',
    spiceLevel: 'none',
  },
  {
    name: 'Spicy Korean Ramen Bowl',
    price: 300,
    description: 'Fiery & flavorful Korean style ramen with gochujang broth, veggies, corn, paneer & spring onions.',
    spiceLevel: 'hot',
  },
];

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(APPLY ? '── APPLY ──' : '── DRY RUN (pass --apply to write) ──');

  const restaurant = await Restaurant.findOne({ name: /^K-Town$/i }).select('name').lean();
  if (!restaurant) throw new Error('K-Town not found');
  const rid = restaurant._id;
  console.log(`restaurant : ${restaurant.name} (${rid})\n`);

  let added = 0;
  for (const [i, spec] of ITEMS.entries()) {
    const existing = await MenuItem.findOne({ restaurantId: rid, name: spec.name }).lean();
    if (existing) { console.log(`SKIP  ${spec.name} — already exists (₹${existing.price}, ${existing.category})`); continue; }
    if (!APPLY) { console.log(`ADD   ${spec.name.padEnd(26)} ₹${spec.price}  [${CATEGORY}]  veg  ${spec.spiceLevel}  +JAIN ₹20`); added++; continue; }
    await MenuItem.create({
      restaurantId: rid,
      category: CATEGORY,
      name: spec.name,
      description: spec.description,
      price: spec.price,
      isVeg: true,
      spiceLevel: spec.spiceLevel,
      prepTime: 15,
      isAvailable: true,
      availabilityMode: 'auto',
      sortOrder: i + 1,
      courseOrder: 3,
      modifierGroups: [JAIN_GROUP],
    });
    console.log(`ADD   ${spec.name.padEnd(26)} ₹${spec.price}  [${CATEGORY}]`);
    added++;
  }

  const all = await MenuItem.find({ restaurantId: rid }).select('name category price isVeg').lean();
  const cats = [...new Set(all.map((x) => x.category))];
  console.log(`\nmenu now: ${all.length} items across ${cats.length} categories`);
  all.filter((x) => x.category === CATEGORY)
    .forEach((x) => console.log(`   ${CATEGORY}: ${x.name} ₹${x.price}${x.isVeg ? ' (veg)' : ''}`));
  console.log(APPLY ? `\n✓ ${added} added` : `\n(dry run — ${added} would be added)`);

  await mongoose.disconnect();
}

main().catch(async (e) => { console.error('ERR', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
