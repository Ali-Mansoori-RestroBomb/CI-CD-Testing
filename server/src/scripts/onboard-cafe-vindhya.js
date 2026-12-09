/**
 * The Vindhya — pure-veg dhaba-style cafe with a TIME-BASED (shift) menu.
 * Owner vindhya@restrobomb.com (password already set to vindhya@2026). Slug: vindhya.
 *
 * Shift hours (Restaurant.settings.serviceSlots) + per-item availableInSlots:
 *   Morning   07:00–12:00 → Paratha, Misal, Maggie/Pasta (+Coffee/Tea*)
 *   Afternoon 12:00–16:00 → Paratha, Misal, Litti Chokha, Veg Thali
 *   Evening   18:00–23:00 → Pav Bhaji, Litti Chokha, (Fries*)
 * The PWA hides items whose slot isn't currently active.
 *
 * Does (idempotent):
 *   1. Activate + full access (enterprise, all features incl. pnl, never-expire)
 *   2. Set the 3 service slots
 *   3. Add menu items with availableInSlots
 *
 *   node src/scripts/onboard-cafe-vindhya.js            # DRY RUN
 *   node src/scripts/onboard-cafe-vindhya.js --apply
 *
 * (*) Coffee/Tea and Fries prices were NOT legible in the photos — omitted, see FLAGS.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import { PLAN_FEATURES } from '../config/plans.js';

const APPLY = process.argv.includes('--apply');
const OWNER_EMAIL = 'vindhya@restrobomb.com';

// Full access: every gateable feature true, limits unlimited. pnl added explicitly
// (it's a repairtree-only key absent from main's PLAN_FEATURES).
const FULL_ACCESS_OVERRIDES = {
  ...Object.fromEntries(Object.keys(PLAN_FEATURES.starter).map((k) =>
    (k === 'tableLimit' || k === 'orderLimit') ? [k, null] : [k, true])),
  pnl: true,
};
const FAR_FUTURE = new Date('2099-12-31T00:00:00.000Z');

const SLOTS = [
  { id: 'morning', name: 'Morning', startTime: '07:00', endTime: '12:00' },
  { id: 'afternoon', name: 'Afternoon', startTime: '12:00', endTime: '16:00' },
  { id: 'evening', name: 'Evening', startTime: '18:00', endTime: '23:00' },
];
const M = ['morning'], A = ['afternoon'], E = ['evening'];
const MA = ['morning', 'afternoon'], AE = ['afternoon', 'evening'];

// [category, name, price, slots, spiceLevel, description?]
const MENU = [
  // MISAL PAV — morning + afternoon
  ['Misal Pav', 'Usal Pav', 55, MA, 'medium'],
  ['Misal Pav', 'Dahi Misal Pav', 75, MA, 'mild'],
  ['Misal Pav', 'Regular Misal', 60, MA, 'medium'],
  ['Misal Pav', 'Kolhapuri Misal', 70, MA, 'hot', 'Most seller'],
  ['Misal Pav', 'Cheese Misal', 90, MA, 'medium'],
  ['Misal Pav', 'Cheese Kolhapuri Misal', 90, MA, 'hot'],
  ['Misal Pav', 'Fry Misal', 100, MA, 'hot', 'Most seller'],

  // PARATHA — morning + afternoon
  ['Paratha', 'Aloo Paratha', 40, MA, 'none'],
  ['Paratha', 'Aloo Paratha + Curd', 60, MA, 'none'],
  ['Paratha', 'Sattu Paratha', 70, MA, 'mild'],
  ['Paratha', 'Sattu Paratha + Curd', 90, MA, 'mild'],
  ['Paratha', 'Paneer Paratha', 80, MA, 'none'],
  ['Paratha', 'Cheese Paratha', 80, MA, 'none'],

  // MAGGIE / PASTA — morning
  ['Maggie / Pasta', 'Plain Maggie', 60, M, 'none'],
  ['Maggie / Pasta', 'Veg Masala Maggie', 70, M, 'mild'],
  ['Maggie / Pasta', 'Cheese Maggie', 80, M, 'none'],
  ['Maggie / Pasta', 'Veg Cheese Maggie', 90, M, 'mild'],
  ['Maggie / Pasta', 'Peri Peri Cheese Maggie', 100, M, 'medium'],
  ['Maggie / Pasta', 'Paneer Masala Maggie', 120, M, 'mild'],
  ['Maggie / Pasta', 'White Sauce Pasta', 169, M, 'none'],
  ['Maggie / Pasta', 'Red Sauce Pasta', 169, M, 'medium'],

  // LITTI CHOKHA — afternoon + evening
  ['Litti Chokha', 'Roasted Litti Chokha', 99, AE, 'mild'],
  ['Litti Chokha', 'Ghee Litti Chokha', 119, AE, 'mild', 'Most seller'],
  ['Litti Chokha', 'Butter Litti Chokha', 119, AE, 'mild'],
  ['Litti Chokha', 'Extra Litti', 20, AE, 'none'],
  ['Litti Chokha', 'Extra Chokha', 40, AE, 'none'],

  // PAV BHAJI — evening
  ['Pav Bhaji', 'Pav Bhaji', 119, E, 'medium'],
  ['Pav Bhaji', 'Cheese Pav Bhaji', 149, E, 'medium'],
  ['Pav Bhaji', 'Tawa Pulav', 89, E, 'medium'],
  ['Pav Bhaji', 'Cheese Tawa Pulav', 119, E, 'medium'],

  // VEG THALI — afternoon
  ['Veg Thali', 'Veg Thali', 100, A, 'mild'],
];

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findOne({ 'owner.email': OWNER_EMAIL });
  if (!restaurant) { console.error('Restaurant not found'); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\n🏔️  The Vindhya setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
  console.log(`   ${restaurant.name} (${rid}) · segment=${restaurant.segment} · active=${restaurant.plan?.isActive}\n`);

  // 1. Activate + full access  2. Service slots
  console.log('━━ 1+2. Activate (full access) + shift hours ━━');
  if (APPLY) {
    await Restaurant.updateOne({ _id: rid }, { $set: {
      'plan.tier': 'enterprise', 'plan.customLabel': 'Full Access (comp)', 'plan.isActive': true,
      'plan.featureOverrides': FULL_ACCESS_OVERRIDES, 'plan.currentPeriodEndsAt': FAR_FUTURE,
      'settings.takeawayEnabled': true, 'settings.cafeMode': true,
      'settings.serviceSlots': SLOTS,
    } });
    console.log(`  ✓ activated, all features on (incl. pnl), never-expire`);
    console.log(`  ✓ shift hours: ${SLOTS.map((s) => `${s.name} ${s.startTime}-${s.endTime}`).join(' · ')}`);
  } else {
    console.log(`  WOULD activate + full access + set slots: ${SLOTS.map((s) => `${s.name} ${s.startTime}-${s.endTime}`).join(' · ')}`);
  }

  // 3. Menu
  console.log('\n━━ 3. Menu items (per-shift) ━━');
  let added = 0, skipped = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const [category, name, price, slots, spiceLevel, description] = MENU[i];
    byCat[category] = (byCat[category] || 0) + 1;
    const exists = await MenuItem.findOne({ restaurantId: rid, name }).lean();
    if (exists) { skipped++; continue; }
    if (APPLY) await MenuItem.create({
      restaurantId: rid, category, name, price, isVeg: true, spiceLevel,
      availableInSlots: slots, isAvailable: true, sortOrder: i, courseOrder: 5,
      ...(description ? { description } : {}),
    });
    added++;
  }
  const slotLabel = { 'Misal Pav': 'morning+afternoon', 'Paratha': 'morning+afternoon', 'Maggie / Pasta': 'morning',
    'Litti Chokha': 'afternoon+evening', 'Pav Bhaji': 'evening', 'Veg Thali': 'afternoon' };
  for (const [c, n] of Object.entries(byCat)) console.log(`  ${c.padEnd(16)} ${String(n).padStart(2)}  [${slotLabel[c]}]`);
  console.log(`  → ${added} ${APPLY ? 'created' : 'to add'} / ${skipped} existing / ${MENU.length} total`);

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  if (APPLY) {
    console.log('✓ DONE  — login vindhya@restrobomb.com / vindhya@2026 · https://vindhya.restrobomb.com');
  } else {
    console.log('FLAGS:');
    console.log('  • COFFEE & TEA (morning) — mentioned but prices not legible in photos → NOT added. Need a clear photo.');
    console.log('  • FRIES / SALTY FRIES (evening) — section visible but prices not legible → NOT added. Need a clear photo.');
    console.log('  • "Extra Litti / Chokha 20/40" split into Extra Litti ₹20 + Extra Chokha ₹40.');
    console.log('  • All veg. Shift windows: Morning 7-12, Afternoon 12-4, Evening 6-11 (gap 4-6pm & overnight = closed).');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
