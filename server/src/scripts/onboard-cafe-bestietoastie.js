/**
 * BESTIE TOASTIE setup — restaurant already created via superadmin
 * (owner bestietoastie@restrobomb.com). Avocado toasts / burrata / sandwiches /
 * momos / croffles cafe. 100% veg. Slug: bestietoastie.
 *
 * Does (idempotent — safe to re-run; existing items are UPDATED in place):
 *   1. Set owner password → bestietoastie@2026
 *   2. Activate the store FULL ACCESS (enterprise + all feature overrides,
 *      never expires) + takeaway / cafe mode
 *   3. Import the menu from onboard-cafe-bestietoastie.menu.json (123 items /
 *      25 categories). Base price = Petpooja column; aggregatorPrice = the
 *      Swiggy/Zomato "Online" column. All items veg.
 *   4. Attach add-on / "Select Your Preparation" modifier groups per category
 *      (see PROFILES below) — applied to all FOOD categories (beverages excluded).
 *   5. Create 4 dine-in tables + 1 counter
 *
 *   node src/scripts/onboard-cafe-bestietoastie.js            # DRY RUN
 *   node src/scripts/onboard-cafe-bestietoastie.js --apply    # write to (production) DB
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import { PLAN_FEATURES } from '../config/plans.js';
import { hashPassword } from '../services/auth.service.js';

const APPLY = process.argv.includes('--apply');
const __dirname = dirname(fileURLToPath(import.meta.url));

const FULL_ACCESS_OVERRIDES = Object.fromEntries(
  Object.keys(PLAN_FEATURES.starter).map((k) =>
    (k === 'tableLimit' || k === 'orderLimit') ? [k, null] : [k, true],
  ),
);
const FAR_FUTURE = new Date('2099-12-31T00:00:00.000Z');
const PROD_PWA_BASE = 'https://bestietoastie.restrobomb.com';
const RID = '6a677e7449b85830800b984a';
const NEW_PASSWORD = 'bestietoastie@2026';

// ── Add-on / "Select Your Preparation" modifier groups (from the sheet's E/F block) ──
const gPreparation = () => ({ id: 'preparation', name: 'Preparation', required: false, min: 0, max: 1, options: [
  { id: 'prep-veg', label: 'Veg (Regular)', priceAdjust: 0 },
  { id: 'prep-jain', label: 'Jain', priceAdjust: 0 },
]});
const gBread = () => ({ id: 'choose-bread', name: 'Choose Your Bread', required: false, min: 0, max: 1, options: [
  { id: 'bread-multigrain', label: 'Multigrain', priceAdjust: 25 },
  { id: 'bread-sourdough', label: 'Sourdough', priceAdjust: 39 },
]});
const gExoticVeg = () => ({ id: 'exotic-veg', name: 'Exotic Veg', required: false, min: 0, max: 7, options: [
  { id: 'ev-bell-pepper', label: 'Red & Green Bell Pepper', priceAdjust: 30 },
  { id: 'ev-zucchini', label: 'Yellow & Green Zucchini', priceAdjust: 30 },
  { id: 'ev-mushroom', label: 'Mushroom', priceAdjust: 30 },
  { id: 'ev-carrot', label: 'Carrot', priceAdjust: 30 },
  { id: 'ev-corn', label: 'Corn', priceAdjust: 30 },
  { id: 'ev-lettuce', label: 'Lettuce / Iceberg', priceAdjust: 30 },
  { id: 'ev-cherry-tomato', label: 'Cherry Tomatoes', priceAdjust: 30 },
]});
const gSeasoning = () => ({ id: 'seasoning', name: 'Seasoning', required: false, min: 0, max: 4, options: [
  { id: 'sea-chilli-flakes', label: 'Chilli Flakes', priceAdjust: 0 },
  { id: 'sea-mix-seeds', label: 'Mix Seeds', priceAdjust: 0 },
  { id: 'sea-black-pepper', label: 'Black Pepper', priceAdjust: 0 },
  { id: 'sea-lemon', label: 'Lemon', priceAdjust: 0 },
]});
const gIceCream = () => ({ id: 'add-ice-cream', name: 'Add Ice Cream', required: false, min: 0, max: 1, options: [
  { id: 'ic-scoop', label: 'Add Ice Cream', priceAdjust: 20 },
]});

// category add-on profile → modifier groups (fresh objects each call)
const PROFILES = {
  full: () => [gPreparation(), gBread(), gExoticVeg(), gSeasoning()],
  noBread: () => [gPreparation(), gExoticVeg(), gSeasoning()],
  dessertCroffle: () => [gIceCream()],
  none: () => undefined,
};

async function run() {
  const MENU = JSON.parse(readFileSync(join(__dirname, 'onboard-cafe-bestietoastie.menu.json'), 'utf8'));
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findById(RID);
  if (!restaurant) { console.error(`Restaurant ${RID} not found.`); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\n🥑 BESTIE TOASTIE setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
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
    console.log(`  ✓ featureOverrides = ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features ON, unlimited tables/orders`);
    console.log('  ✓ takeaway + cafe mode enabled');
  } else {
    console.log(`  WOULD set password → ${NEW_PASSWORD}`);
    console.log('  WOULD set plan → enterprise "Full Access (comp)", isActive=true, never-expire');
    console.log(`  WOULD enable ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features, unlimited`);
    console.log('  WOULD enable takeaway + cafe mode');
  }

  // 3 + 4. Menu (upsert by name + category) with add-on modifier groups
  console.log('\n━━ 3-4. Menu items + add-ons ━━');
  let created = 0, updated = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const it = MENU[i];
    if (!byCat[it.category]) byCat[it.category] = { n: 0, profile: it.profile };
    byCat[it.category].n++;
    const modifierGroups = PROFILES[it.profile]();
    const doc = {
      restaurantId: rid, category: it.category, name: it.name, price: it.price,
      ...(it.online != null ? { aggregatorPrice: it.online } : {}),
      ...(it.description ? { description: it.description } : {}),
      ...(modifierGroups ? { modifierGroups } : {}),
      isVeg: true, isAvailable: true, sortOrder: i, courseOrder: it.course,
    };
    const exists = await MenuItem.findOne({ restaurantId: rid, name: it.name, category: it.category });
    if (exists) {
      if (APPLY) {
        const $set = { price: doc.price, isVeg: true, sortOrder: i, courseOrder: it.course };
        if (it.online != null) $set.aggregatorPrice = it.online;
        if (it.description) $set.description = it.description;
        const $unset = {};
        if (modifierGroups) $set.modifierGroups = modifierGroups; else $unset.modifierGroups = 1;
        await MenuItem.updateOne({ _id: exists._id }, { $set, ...(Object.keys($unset).length ? { $unset } : {}) });
      }
      updated++;
    } else {
      if (APPLY) await MenuItem.create(doc);
      created++;
    }
  }
  for (const [c, v] of Object.entries(byCat)) console.log(`  ${c.padEnd(26)} ${String(v.n).padStart(2)} items   [${v.profile}]`);
  console.log(`  → ${created} ${APPLY ? 'created' : 'to create'} / ${updated} ${APPLY ? 'updated' : 'to update'} / ${MENU.length} total`);

  // 5. Tables: 4 dine-in + 1 counter
  console.log('\n━━ 5. Tables (4 dine-in + counter) ━━');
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
    console.log(`  Ordering link : ${PROD_PWA_BASE}`);
    if (counter) console.log(`  Counter menu  : ${PROD_PWA_BASE}/r/${rid}/counter/${counter.qrToken}`);
    if (dine[0]) console.log(`  Table 1 QR    : ${PROD_PWA_BASE}/r/${rid}/t/${dine[0].qrToken}`);
  } else {
    console.log('NOTES:');
    console.log('  • 100% veg cafe — all items isVeg=true.');
    console.log('  • Base price = Petpooja column; aggregatorPrice = Swiggy/Zomato "Online" column.');
    console.log('  • Add-ons: full=[Prep,Bread,ExoticVeg,Seasoning], noBread=[Prep,ExoticVeg,Seasoning],');
    console.log('    dessertCroffle=[+₹20 Ice Cream]. Beverages + French Toast = none.');
    console.log('  • Plan = FULL ACCESS (enterprise + all-feature overrides, never expires).');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
