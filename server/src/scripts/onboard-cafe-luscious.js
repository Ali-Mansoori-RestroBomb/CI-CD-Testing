/**
 * LUSCIOUS setup — restaurant already created via superadmin
 * (owner luscious@restrobobm.com — note the domain typo). Waffles & desserts
 * cafe (Mumbai; Kandivali/Borivali/Malad/Mira Road). Slug: luscious.
 *
 * Does (idempotent):
 *   1. Set owner password → luscious@2026
 *   2. Activate the store FULL ACCESS (enterprise + all feature overrides,
 *      never expires) + takeaway / cafe mode
 *   3. Add menu items from the printed menu card (55 items / 10 categories;
 *      Cakes Bowl carries Small/Large price variants)
 *   4. Create 4 dine-in tables + 1 counter
 *
 *   node src/scripts/onboard-cafe-luscious.js            # DRY RUN
 *   node src/scripts/onboard-cafe-luscious.js --apply    # write to (production) DB
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import { PLAN_FEATURES } from '../config/plans.js';
import { hashPassword } from '../services/auth.service.js';

const APPLY = process.argv.includes('--apply');

// "Full access to everything": every gateable feature → true, limits → unlimited.
const FULL_ACCESS_OVERRIDES = Object.fromEntries(
  Object.keys(PLAN_FEATURES.starter).map((k) =>
    (k === 'tableLimit' || k === 'orderLimit') ? [k, null] : [k, true],
  ),
);
const FAR_FUTURE = new Date('2099-12-31T00:00:00.000Z'); // never expire
const PROD_PWA_BASE = 'https://luscious.restrobomb.com';
const RID = '6a6384c62f4de3deeb5355d6';
const NEW_PASSWORD = 'luscious@2026';

// Cakes Bowl come in two sizes.
const bowl = (small, large) => [
  { key: 'small', label: 'Small (300ml)', price: small },
  { key: 'large', label: 'Large (500ml)', price: large },
];

// [category, name, price, variants?]  — all items veg (desserts).
// `price` = base price (= Small for variant items).
const MENU = [
  // Popsicle Waffles
  ['Popsicle Waffles', 'Triple Chocolate Waffle', 79],
  ['Popsicle Waffles', 'Sprinkle Waffle', 89],
  ['Popsicle Waffles', 'Oreo Waffle', 119],
  ['Popsicle Waffles', 'Kit-Kat Waffle', 119],
  ['Popsicle Waffles', 'Lotus Biscoff Waffle', 139],
  ['Popsicle Waffles', 'Brownie Waffle', 139],
  ['Popsicle Waffles', 'Nutella Waffle', 139],
  ['Popsicle Waffles', 'Kit-Kat + Nutella Waffle', 149],
  ['Popsicle Waffles', 'Brownie + Nutella Waffle', 149],
  ['Popsicle Waffles', 'Paan Waffle', 149],
  ['Popsicle Waffles', 'Pista Kunafa Waffle', 149],

  // Cakes Bowl (Small 300ml / Large 500ml)
  ['Cakes Bowl', 'Classic Chocolate Bowl', 199, bowl(199, 249)],
  ['Cakes Bowl', 'Triple Chocolate Bowl', 199, bowl(199, 249)],
  ['Cakes Bowl', 'Dutch Chocolate Bowl', 219, bowl(219, 269)],
  ['Cakes Bowl', 'Nutella Bowl', 219, bowl(219, 269)],
  ['Cakes Bowl', 'Oreo Chocolate Bowl', 219, bowl(219, 269)],
  ['Cakes Bowl', 'Lotus Biscoff Bowl', 229, bowl(229, 299)],
  ['Cakes Bowl', 'Kit-Kat + Nutella Bowl', 229, bowl(229, 299)],
  ['Cakes Bowl', 'Pista Kunafa Bowl', 229, bowl(229, 299)],

  // Scoopable Smash Cookies
  ['Scoopable Smash Cookies', 'Vanilla with Dark Chocolate Chunk', 229],
  ['Scoopable Smash Cookies', 'Tri Chocolate Smash Cookie', 249],
  ['Scoopable Smash Cookies', 'Red Velvet Smash Cookie', 279],
  ['Scoopable Smash Cookies', 'Blueberry Smash Cookie', 279],

  // Brussels Waffles — Classic
  ['Classic Waffles', 'Nutella Waffle', 179],
  ['Classic Waffles', 'Triple Chocolate Waffle', 179],
  ['Classic Waffles', 'Maple Butter', 149],
  ['Classic Waffles', 'Caramel with Banana', 219],
  ['Classic Waffles', 'Nutella with Banana', 219],

  // Brussels Waffles — Chocolate Mousse Cream
  ['Chocolate Mousse Cream', 'Belgian Chocolate Mousse', 199],
  ['Chocolate Mousse Cream', 'Oreo Chocolate Mousse', 219],
  ['Chocolate Mousse Cream', 'Kit-Kat', 219],
  ['Chocolate Mousse Cream', 'Nutella', 249],
  ['Chocolate Mousse Cream', 'Ferrero Rocher', 249],
  ['Chocolate Mousse Cream', 'Walnut Fudge Brownie', 279],

  // Brussels Waffles — Cheese Cream Waffles
  ['Cheese Cream Waffles', 'Blueberry Waffle', 229],
  ['Cheese Cream Waffles', 'Strawberry Waffle', 229],
  ['Cheese Cream Waffles', 'Caramel Cheese Waffle', 229],
  ['Cheese Cream Waffles', 'Nutella Waffle', 269],
  ['Cheese Cream Waffles', 'Biscoff Waffle', 269],
  ['Cheese Cream Waffles', 'Tiramisu Waffle', 299],
  ['Cheese Cream Waffles', 'Nutella with Tiramisu', 299],

  // Dessert Platters
  ['Dessert Platters', 'Waffle Disc Platter', 199],
  ['Dessert Platters', 'Brownie', 199],
  ['Dessert Platters', 'Fudge Brownie', 249],
  ['Dessert Platters', 'Waffle Brownie', 249],

  // Tres Leches
  ['Tres Leches', 'Classic Tres Leches', 249],
  ['Tres Leches', 'Chocolate Tres Leches', 249],
  ['Tres Leches', 'Biscoff Tres Leches', 249],
  ['Tres Leches', 'Tiramisu Tres Leches', 249],
  ['Tres Leches', 'Rose Milk Tres Leches', 249],

  // Gourmet Waffles
  ['Gourmet Waffles', 'Nutella Overload Waffle', 299],
  ['Gourmet Waffles', 'Almond Fudge Brownie', 299],
  ['Gourmet Waffles', 'Lotus Biscoff', 299],
  ['Gourmet Waffles', 'Ferrero Rocher Waffle', 299],

  // Chocolate Fondue
  ['Chocolate Fondue', 'Four Chocolate Fondue', 549],
];

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findById(RID);
  if (!restaurant) { console.error(`Restaurant ${RID} not found.`); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\n🧇 LUSCIOUS setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
  console.log(`   ${restaurant.name.trim()} (${rid}) · slug=${restaurant.slug} · email=${restaurant.owner?.email} · plan=${restaurant.plan?.tier} · active=${restaurant.plan?.isActive}\n`);

  // 1 + 2. Password + activate full access
  console.log('━━ 1-2. Password + Activate (FULL ACCESS) ━━');
  if (APPLY) {
    const passwordHash = await hashPassword(NEW_PASSWORD);
    await Restaurant.updateOne({ _id: rid }, { $set: {
      'owner.passwordHash': passwordHash,
      'plan.tier': 'enterprise',
      'plan.customLabel': 'Full Access (comp)',
      'plan.isActive': true,
      'plan.featureOverrides': FULL_ACCESS_OVERRIDES,
      'plan.tableLimitOverride': null,
      'plan.currentPeriodEndsAt': FAR_FUTURE,
      'settings.takeawayEnabled': true,
      'settings.cafeMode': true,
    } });
    console.log(`  ✓ password → ${NEW_PASSWORD}`);
    console.log('  ✓ plan → enterprise + "Full Access (comp)", isActive = true, never expires');
    console.log(`  ✓ featureOverrides = ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features ON (kioskMode, fastPos, brain*, inventory, marketingKit), unlimited tables/orders`);
    console.log('  ✓ takeaway + cafe mode enabled');
  } else {
    console.log(`  WOULD set password → ${NEW_PASSWORD}`);
    console.log('  WOULD set plan → enterprise "Full Access (comp)", isActive=true, never-expire');
    console.log(`  WOULD enable ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features (kioskMode, fastPos, brain*, inventory, marketingKit, aggregatorSync), unlimited`);
    console.log('  WOULD enable takeaway + cafe mode');
  }

  // 3. Menu (dedup by name + category — several names repeat across categories)
  console.log('\n━━ 3. Menu items ━━');
  let added = 0, skipped = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const [category, name, price, variants] = MENU[i];
    byCat[category] = (byCat[category] || 0) + 1;
    const exists = await MenuItem.findOne({ restaurantId: rid, name, category }).lean();
    if (exists) { skipped++; continue; }
    if (APPLY) await MenuItem.create({
      restaurantId: rid, category, name, price, isVeg: true,
      ...(variants ? { priceVariants: variants, variantType: 'serving' } : {}),
      isAvailable: true, sortOrder: i, courseOrder: 5,
    });
    added++;
  }
  for (const [c, n] of Object.entries(byCat)) console.log(`  ${c.padEnd(26)} ${n} items`);
  console.log(`  → ${added} ${APPLY ? 'created' : 'to add'} / ${skipped} existing / ${MENU.length} total`);

  // 4. Tables: 4 dine-in + 1 counter
  console.log('\n━━ 4. Tables (4 dine-in + counter) ━━');
  const { generateTableToken } = await import('../services/qr.service.js');
  const ensureTable = async (spec) => {
    const existing = spec.tableType === 'counter'
      ? await Table.findOne({ restaurantId: rid, tableType: 'counter' })
      : await Table.findOne({ restaurantId: rid, tableNumber: spec.tableNumber, tableType: 'dine_in' });
    if (existing) { console.log(`  SKIP  ${spec.label} (exists)`); return existing; }
    if (!APPLY) { console.log(`  ADD   ${spec.label}`); return null; }
    const t = await Table.create({ restaurantId: rid, qrToken: generateTableToken(), isActive: true, orderingEnabled: true, ...spec });
    console.log(`  ADD   ${spec.label} (token=${t.qrToken})`);
    return t;
  };
  const dine = [];
  for (let n = 1; n <= 4; n++) dine.push(await ensureTable({ tableNumber: n, label: `Table ${n}`, tableType: 'dine_in', capacity: 4 }));
  const counter = await ensureTable({ tableNumber: 0, label: 'Counter', tableType: 'counter', capacity: 1 });

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  if (APPLY) {
    console.log('✓ DONE');
    console.log(`  Login         : ${restaurant.owner?.email} / ${NEW_PASSWORD}`);
    console.log(`  Dashboard     : https://app.restrobomb.com/login`);
    console.log(`  Restaurant ID : ${rid}`);
    console.log(`  Counter menu  : ${PROD_PWA_BASE}/r/${rid}/counter/${counter?.qrToken}`);
    if (dine[0]) console.log(`  Table 1 QR    : ${PROD_PWA_BASE}/r/${rid}/t/${dine[0].qrToken}`);
  } else {
    console.log('FLAGS:');
    console.log('  • Waffles & desserts; all items isVeg=true.');
    console.log('  • Cakes Bowl carry Small(300ml)/Large(500ml) price variants.');
    console.log('  • Plan = FULL ACCESS (enterprise + all-feature overrides incl. kioskMode, never expires).');
    console.log('  • Kiosk plan-feature ON, but settings.kiosk landing NOT auto-enabled (toggle in dashboard when ready).');
    console.log('  • Owner email carries a typo domain: luscious@restrobobm.com (as created in superadmin).');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
