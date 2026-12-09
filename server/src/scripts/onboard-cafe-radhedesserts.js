/**
 * RADHE DESSERTS setup — restaurant already created via superadmin
 * (owner radhe@restrobomb.com). "Where Sweet Dreams Come True" — 100% pure veg
 * desserts (bowl cakes, bomboloni, waffles, cheesecakes, tiramisu, scoopable
 * cookies) + Radhe Sip drinks (cold coffee, milkshakes, iced tea, mocktails).
 * Slug: radhedesserts.
 *
 * Does (idempotent — existing items UPDATED in place on re-run):
 *   1. Set owner password → radhedesserts@2026
 *   2. FULL SUITE access: enterprise + all feature overrides (never expires) +
 *      all 6 feature flags + takeaway / cafe mode + activate
 *   3. Menu from the 3 printed cards (71 items / 11 categories). Bowl Cake has
 *      Small/Medium variants. Explicit add-ons: cookie-bowl chocolate dip,
 *      flavour choices, and Popping Boba (+₹40) on all drink categories.
 *   4. Create 10 non-AC dine-in spots + 1 counter
 *
 *   node src/scripts/onboard-cafe-radhedesserts.js            # DRY RUN
 *   node src/scripts/onboard-cafe-radhedesserts.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import { PLAN_FEATURES } from '../config/plans.js';
import { hashPassword } from '../services/auth.service.js';

const APPLY = process.argv.includes('--apply');

const FULL_ACCESS_OVERRIDES = Object.fromEntries(
  Object.keys(PLAN_FEATURES.starter).map((k) =>
    (k === 'tableLimit' || k === 'orderLimit') ? [k, null] : [k, true],
  ),
);
const ALL_FLAGS = {
  'flags.unifiedInventory': true, 'flags.unifiedInventoryPage': true,
  'flags.spotMapOrdering': true, 'flags.inventoryHome': true,
  'flags.pickupBoard': true, 'flags.dailyReportBankOut': true,
};
const FAR_FUTURE = new Date('2099-12-31T00:00:00.000Z');
const PROD_PWA_BASE = 'https://radhedesserts.restrobomb.com';
const RID = '6a68556f49b858308010ff93';
const NEW_PASSWORD = 'radhedesserts@2026';

// ── Modifier groups ──
const gChocDip = () => ({ id: 'choc-dip', name: 'Chocolate Dip', required: true, min: 1, max: 1, options: [
  { id: 'dip-dark', label: 'Dark Chocolate', priceAdjust: 0 },
  { id: 'dip-milk', label: 'Milk Chocolate', priceAdjust: 0 },
  { id: 'dip-white', label: 'White Chocolate', priceAdjust: 0 },
]});
const gCoffeeFlavour = () => ({ id: 'coffee-flavour', name: 'Flavour', required: true, min: 1, max: 1, options: [
  { id: 'cf-chocolate', label: 'Chocolate', priceAdjust: 0 },
  { id: 'cf-caramel', label: 'Caramel', priceAdjust: 0 },
  { id: 'cf-hazelnut', label: 'Hazelnut', priceAdjust: 0 },
  { id: 'cf-nutella', label: 'Nutella', priceAdjust: 0 },
]});
const gMojitoFlavour = () => ({ id: 'mojito-flavour', name: 'Flavour', required: true, min: 1, max: 1, options: [
  { id: 'mj-mint', label: 'Mint', priceAdjust: 0 },
  { id: 'mj-passion-fruit', label: 'Passion Fruit', priceAdjust: 0 },
  { id: 'mj-watermelon', label: 'Watermelon', priceAdjust: 0 },
  { id: 'mj-strawberry', label: 'Strawberry', priceAdjust: 0 },
  { id: 'mj-black-currant', label: 'Black Currant', priceAdjust: 0 },
  { id: 'mj-passionate-vanilla', label: 'Passionate Vanilla', priceAdjust: 0 },
]});
// Popping Boba (+₹40) — add-on on any drink
const gBoba = () => ({ id: 'popping-boba', name: 'Add Popping Boba (+₹40)', required: false, min: 0, max: 1, options: [
  { id: 'boba-strawberry', label: 'Strawberry', priceAdjust: 40 },
  { id: 'boba-blueberry', label: 'Blueberry', priceAdjust: 40 },
  { id: 'boba-raspberry', label: 'Raspberry', priceAdjust: 40 },
  { id: 'boba-watermelon', label: 'Watermelon', priceAdjust: 40 },
  { id: 'boba-litchi', label: 'Litchi', priceAdjust: 40 },
  { id: 'boba-coffee', label: 'Coffee', priceAdjust: 40 },
]});

const sm = (small, medium) => [
  { key: 'small', label: 'Small', price: small },
  { key: 'medium', label: 'Medium', price: medium },
];

// { category, name, price, course, variants?, mods?, desc? }
const MENU = [
  // ── DESSERTS (course 5) ──
  // Bowl Cake (Small / Medium)
  { c: 'Bowl Cake', n: 'Nutella Bowl', p: 170, v: sm(170, 220) },
  { c: 'Bowl Cake', n: 'Classic Bowl', p: 160, v: sm(160, 200) },
  { c: 'Bowl Cake', n: '3/1 Bowl', p: 170, v: sm(170, 230) },
  { c: 'Bowl Cake', n: 'KitKat Bowl', p: 180, v: sm(180, 230) },
  { c: 'Bowl Cake', n: 'Oreo Bowl', p: 180, v: sm(180, 230) },
  { c: 'Bowl Cake', n: 'Coffee Bowl', p: 180, v: sm(180, 230) },
  { c: 'Bowl Cake', n: 'Lotus Biscoff Bowl', p: 180, v: sm(180, 250) },
  { c: 'Bowl Cake', n: 'Dry Fruit Bowl', p: 180, v: sm(180, 250) },
  // Bomboloni
  { c: 'Bomboloni', n: 'Nutella Bomboloni', p: 170 },
  { c: 'Bomboloni', n: 'Dark Heaven', p: 160 },
  { c: 'Bomboloni', n: 'KitKat Crunch', p: 170 },
  { c: 'Bomboloni', n: 'Oreo World', p: 170 },
  { c: 'Bomboloni', n: 'Brownie Heaven', p: 170 },
  { c: 'Bomboloni', n: 'Triple Heaven', p: 180 },
  // Waffles
  { c: 'Waffles', n: 'Nutella Waffle', p: 170 },
  { c: 'Waffles', n: 'Brownie World', p: 180 },
  { c: 'Waffles', n: 'Triple Chocolate', p: 180 },
  { c: 'Waffles', n: 'Oreo Crunch', p: 180 },
  { c: 'Waffles', n: 'KitKat Love', p: 180 },
  { c: 'Waffles', n: 'Dark World', p: 160 },
  { c: 'Waffles', n: 'Milky Love', p: 160 },
  // Cheese Cakes
  { c: 'Cheese Cakes', n: 'Nutella Cheesecake', p: 160 },
  { c: 'Cheese Cakes', n: 'Lotus Biscoff', p: 160 },
  { c: 'Cheese Cakes', n: 'Dark Chocolate', p: 160 },
  { c: 'Cheese Cakes', n: 'Brownie Cheesecake', p: 170 },
  { c: 'Cheese Cakes', n: 'KitKat Cheesecake', p: 170 },
  { c: 'Cheese Cakes', n: 'Oreo Cheesecake', p: 170 },
  { c: 'Cheese Cakes', n: 'Triple Chocolate', p: 180 },
  { c: 'Cheese Cakes', n: 'Blueberry Cheesecake', p: 150 },
  { c: 'Cheese Cakes', n: 'Strawberry Cheesecake', p: 150 },
  // Tiramisu
  { c: 'Tiramisu', n: 'Classic', p: 160 },
  { c: 'Tiramisu', n: 'Strawberry', p: 160 },
  { c: 'Tiramisu', n: 'Blueberry', p: 160 },
  { c: 'Tiramisu', n: 'Nutella', p: 170 },
  { c: 'Tiramisu', n: 'Tiramisu Trifle', p: 180 },
  { c: 'Tiramisu', n: 'Tiramisu Brownie', p: 180 },
  // Hot Cookie with Ice Cream
  { c: 'Hot Cookie with Ice Cream', n: 'Classic Chocolate', p: 180 },
  { c: 'Hot Cookie with Ice Cream', n: 'Nutella Love Cookie', p: 200 },
  { c: 'Hot Cookie with Ice Cream', n: 'Biscoff Love Cookie', p: 200 },
  { c: 'Hot Cookie with Ice Cream', n: 'Dry Fruit Cookie', p: 220 },
  { c: 'Hot Cookie with Ice Cream', n: 'Triple Heaven Cookie', p: 220 },
  { c: 'Hot Cookie with Ice Cream', n: 'Red Velvet Cookie', p: 220 },
  { c: 'Hot Cookie with Ice Cream', n: 'Amethyst Cookie', p: 220 },
  { c: 'Hot Cookie with Ice Cream', n: 'Brownie Brookie', p: 220 },
  // Cookie Bowl (choose chocolate dip)
  { c: 'Cookie Bowl', n: 'Cookie Bowl', p: 200, mods: [gChocDip()], desc: '4 Belgian Chocolate Cookies with rich chocolate dip, served warm with ice cream' },

  // ── DRINKS — Radhe Sip (course 4) ──
  // Cold Coffee
  { c: 'Cold Coffee', n: 'Iced / Cold Coffee', p: 140, course: 4, mods: [gBoba()] },
  { c: 'Cold Coffee', n: 'Flavoured Cold Coffee', p: 150, course: 4, mods: [gCoffeeFlavour(), gBoba()] },
  { c: 'Cold Coffee', n: 'Iced Black Coffee', p: 110, course: 4, mods: [gBoba()] },
  // Milkshake (7 @150)
  { c: 'Milkshake', n: 'KitKat', p: 150, course: 4, mods: [gBoba()] },
  { c: 'Milkshake', n: 'Oreo', p: 150, course: 4, mods: [gBoba()] },
  { c: 'Milkshake', n: 'Choco Hazel', p: 150, course: 4, mods: [gBoba()] },
  { c: 'Milkshake', n: 'Salted Caramel', p: 150, course: 4, mods: [gBoba()] },
  { c: 'Milkshake', n: 'Vanilla', p: 150, course: 4, mods: [gBoba()] },
  { c: 'Milkshake', n: 'Strawberry', p: 150, course: 4, mods: [gBoba()] },
  { c: 'Milkshake', n: 'Black Currant', p: 150, course: 4, mods: [gBoba()] },
  // Milkshake — Premium Range (4 @160)
  { c: 'Milkshake', n: 'Triple Berry', p: 160, course: 4, mods: [gBoba()] },
  { c: 'Milkshake', n: 'Oreo Berry', p: 160, course: 4, mods: [gBoba()] },
  { c: 'Milkshake', n: 'Nutella', p: 160, course: 4, mods: [gBoba()] },
  { c: 'Milkshake', n: 'Brownie', p: 160, course: 4, mods: [gBoba()] },
  // Iced Tea (7 @130)
  { c: 'Iced Tea', n: 'Lemon', p: 130, course: 4, mods: [gBoba()] },
  { c: 'Iced Tea', n: 'Peach', p: 130, course: 4, mods: [gBoba()] },
  { c: 'Iced Tea', n: 'Mint', p: 130, course: 4, mods: [gBoba()] },
  { c: 'Iced Tea', n: 'Passion Fruit', p: 130, course: 4, mods: [gBoba()] },
  { c: 'Iced Tea', n: 'Strawberry', p: 130, course: 4, mods: [gBoba()] },
  { c: 'Iced Tea', n: 'Blueberry', p: 130, course: 4, mods: [gBoba()] },
  { c: 'Iced Tea', n: 'Black Currant', p: 130, course: 4, mods: [gBoba()] },
  // Mocktail
  { c: 'Mocktail', n: 'Blue Lagoon', p: 140, course: 4, mods: [gBoba()] },
  { c: 'Mocktail', n: 'Pineapple Colada', p: 140, course: 4, mods: [gBoba()] },
  { c: 'Mocktail', n: 'Flavoured Mojito', p: 150, course: 4, mods: [gMojitoFlavour(), gBoba()] },
  { c: 'Mocktail', n: 'Berry Blast', p: 160, course: 4, mods: [gBoba()] },
  { c: 'Mocktail', n: 'Berry Melon', p: 160, course: 4, mods: [gBoba()] },
];

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findById(RID);
  if (!restaurant) { console.error(`Restaurant ${RID} not found.`); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\n🍰 RADHE DESSERTS setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
  console.log(`   ${restaurant.name.trim()} (${rid}) · slug=${restaurant.slug} · email=${restaurant.owner?.email} · plan=${restaurant.plan?.tier} · active=${restaurant.plan?.isActive}\n`);

  // 1 + 2. Password + full suite + activate
  console.log('━━ 1-2. Password + FULL SUITE + Activate ━━');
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
      ...ALL_FLAGS,
    } });
    console.log(`  ✓ password → ${NEW_PASSWORD}`);
    console.log('  ✓ plan → enterprise "Full Access (comp)", isActive = true, never expires');
    console.log(`  ✓ featureOverrides = ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features ON, unlimited`);
    console.log('  ✓ all 6 feature flags ON + takeaway + cafe mode');
  } else {
    console.log(`  WOULD set password → ${NEW_PASSWORD}`);
    console.log('  WOULD set plan enterprise "Full Access (comp)", never-expire + activate');
    console.log(`  WOULD enable ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features + all 6 flags + takeaway/cafe`);
  }

  // 3. Menu (upsert by name + category)
  console.log('\n━━ 3. Menu items ━━');
  let created = 0, updated = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const it = MENU[i];
    byCat[it.c] = (byCat[it.c] || 0) + 1;
    const doc = {
      restaurantId: rid, category: it.c, name: it.n, price: it.p,
      ...(it.v ? { priceVariants: it.v, variantType: 'portion' } : {}),
      ...(it.mods ? { modifierGroups: it.mods } : {}),
      ...(it.desc ? { description: it.desc } : {}),
      isVeg: true, isAvailable: true, sortOrder: i, courseOrder: it.course || 5,
    };
    const exists = await MenuItem.findOne({ restaurantId: rid, name: it.n, category: it.c });
    if (exists) {
      if (APPLY) {
        const $set = { price: it.p, isVeg: true, sortOrder: i, courseOrder: it.course || 5 };
        const $unset = {};
        if (it.v) $set.priceVariants = it.v, $set.variantType = 'portion'; else $unset.priceVariants = 1;
        if (it.mods) $set.modifierGroups = it.mods; else $unset.modifierGroups = 1;
        if (it.desc) $set.description = it.desc;
        await MenuItem.updateOne({ _id: exists._id }, { $set, ...(Object.keys($unset).length ? { $unset } : {}) });
      }
      updated++;
    } else {
      if (APPLY) await MenuItem.create(doc);
      created++;
    }
  }
  for (const [c, n] of Object.entries(byCat)) console.log(`  ${c.padEnd(28)} ${String(n).padStart(2)} items`);
  console.log(`  → ${created} ${APPLY ? 'created' : 'to create'} / ${updated} ${APPLY ? 'updated' : 'to update'} / ${MENU.length} total`);

  // 4. Tables: 10 non-AC dine-in spots + 1 counter
  console.log('\n━━ 4. Spots (10 non-AC + counter) ━━');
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
  for (let n = 1; n <= 10; n++) dine.push(await ensureTable({ tableNumber: n, label: `Table ${n}`, tableType: 'dine_in', isAc: false, floorOrWing: 'Non-AC', capacity: 4 }));
  const counter = await ensureTable({ tableNumber: 0, label: 'Counter', tableType: 'counter', capacity: 1 });

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  if (APPLY) {
    console.log('✓ DONE');
    console.log(`  Login         : ${restaurant.owner?.email} / ${NEW_PASSWORD}`);
    console.log(`  Dashboard     : https://app.restrobomb.com/login`);
    console.log(`  Ordering link : ${PROD_PWA_BASE}`);
    if (counter) console.log(`  Counter menu  : ${PROD_PWA_BASE}/r/${rid}/counter/${counter.qrToken}`);
    if (dine[0]) console.log(`  Table 1 QR    : ${PROD_PWA_BASE}/r/${rid}/t/${dine[0].qrToken}`);
  } else {
    console.log('NOTES:');
    console.log('  • 100% pure veg — all items isVeg=true.');
    console.log('  • Bowl Cake = Small/Medium variants. Add-ons: cookie-bowl choc dip, coffee/mojito flavour, Popping Boba (+₹40) on all drinks.');
    console.log('  • FULL SUITE: enterprise + all features + all 6 flags, never expires.');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
