/**
 * KEBABJI setup — restaurant already created via superadmin (owner kebabji@restrobomb.com).
 * Non-veg kebab / tikka counter, mostly counter + takeaway. Slug: kebabji.
 *
 * Does (idempotent):
 *   1. Set owner password → kebabji@2026
 *   2. Activate the store (plan.isActive = true; keeps the superadmin-chosen Cafe Growth plan)
 *      + enable takeaway / cafe mode
 *   3. Add menu items from the KEBABJI menu card
 *   4. Create 2 dine-in tables + 1 counter
 *
 *   node src/scripts/onboard-cafe-kebabji.js            # DRY RUN
 *   node src/scripts/onboard-cafe-kebabji.js --apply    # write to (production) DB
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import { PLAN_FEATURES } from '../config/plans.js';

const APPLY = process.argv.includes('--apply');

// "Full access to everything": every gateable feature → true, limits → unlimited.
// Built from the canonical feature-key set (PLAN_FEATURES.starter keys = the keys
// getPlanFeatures() will honour as overrides). Overrides win over the tier base, so
// this grants ALL features regardless of tier — including cafe/qsr-only keys
// (fastPos, aggregatorSync, counterFlow, …) that even the `enterprise` tier omits.
const FULL_ACCESS_OVERRIDES = Object.fromEntries(
  Object.keys(PLAN_FEATURES.starter).map((k) =>
    (k === 'tableLimit' || k === 'orderLimit') ? [k, null] : [k, true],
  ),
);
const FAR_FUTURE = new Date('2099-12-31T00:00:00.000Z'); // never expire
const PROD_PWA_BASE = 'https://kebabji.restrobomb.com';
const OWNER_EMAIL = 'kebabji@restrobomb.com';

const NV = false, V = true;
// [category, name, price, isVeg, spiceLevel]
const MENU = [
  ['Tikkas', 'Tandoori Tikka', 110, NV, 'mild'],
  ['Tikkas', 'Malai Tikka', 120, NV, 'none'],
  ['Tikkas', 'Kalamiri Tikka', 120, NV, 'medium'],
  ['Tikkas', 'Peri Peri Tikka', 120, NV, 'medium'],

  ['Tikka Roll', 'Bhuna Roll', 99, NV, 'medium'],
  ['Tikka Roll', 'Butter Chicken Roll', 99, NV, 'none'],
  ['Tikka Roll', 'Tandoori Tikka Roll', 130, NV, 'mild'],
  ['Tikka Roll', 'Malai Tikka Roll', 140, NV, 'none'],
  ['Tikka Roll', 'Kalamiri Tikka Roll', 140, NV, 'medium'],
  ['Tikka Roll', 'Peri Peri Tikka Roll', 150, NV, 'medium'],

  ['Tawa', 'Tawa Roll', 60, NV, 'mild'],
  ['Tawa', 'Baida Roti', 70, NV, 'mild'],
  ['Tawa', 'Naan Sandwich', 60, NV, 'none'],

  ['Bun Sliders', 'Butter Chicken Bun', 49, NV, 'none'],
  ['Bun Sliders', 'Bhuna Bun', 49, NV, 'medium'],
  ['Bun Sliders', 'Egg Bhuna Bun', 59, NV, 'medium'],
  ['Bun Sliders', 'Cheese Butter Chicken Bun', 69, NV, 'none'],
  ['Bun Sliders', 'Chicken Seekh Bun', 59, NV, 'mild'],

  ['Tandoori & Kebabs', 'Seekh Kebab (per pc)', 40, NV, 'mild'],
  ['Tandoori & Kebabs', 'Tandoori Chicken Leg', 149, NV, 'mild'],
  ['Tandoori & Kebabs', 'Full Tandoori', 279, NV, 'mild'],

  ['Add-Ons', 'Cheese', 20, V, 'none'],
  ['Add-Ons', 'Butter', 15, V, 'none'],
  ['Add-Ons', 'Mayo', 15, V, 'none'],

  ['Extras', 'Rumali Roti (per pc)', 20, V, 'none'],
  ['Extras', 'Bun (per pc)', 15, V, 'none'],
  ['Extras', 'Paratha (per pc)', 20, V, 'none'],
];

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findOne({ 'owner.email': OWNER_EMAIL });
  if (!restaurant) { console.error(`Restaurant for ${OWNER_EMAIL} not found.`); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\n🍢 KEBABJI setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
  console.log(`   ${restaurant.name} (${rid}) · slug=${restaurant.slug} · plan=${restaurant.plan?.tier}/${restaurant.plan?.customLabel} · active=${restaurant.plan?.isActive}\n`);

  // 2. Activate with FULL ACCESS + settings (password left untouched — see NEW_PASSWORD note)
  console.log('━━ 2. Activate (FULL ACCESS) ━━');
  if (APPLY) {
    await Restaurant.updateOne({ _id: rid }, { $set: {
      'plan.tier': 'enterprise',
      'plan.customLabel': 'Full Access (comp)',
      'plan.isActive': true,
      'plan.featureOverrides': FULL_ACCESS_OVERRIDES,
      'plan.tableLimitOverride': null,
      'plan.currentPeriodEndsAt': FAR_FUTURE,
      'settings.takeawayEnabled': true,
      'settings.cafeMode': true,
    } });
    console.log('  ✓ plan → enterprise + "Full Access (comp)", isActive = true, never expires');
    console.log(`  ✓ featureOverrides = ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features ON, tables/orders unlimited`);
    console.log('  ✓ takeaway + cafe mode enabled');
    console.log('  • password left unchanged (intentional)');
  } else {
    console.log('  WOULD set plan → enterprise "Full Access (comp)", isActive=true, never-expire');
    console.log(`  WOULD enable ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features (incl. fastPos, aggregatorSync, inventory, brain*, …), unlimited tables/orders`);
    console.log('  WOULD enable takeaway + cafe mode');
    console.log('  • password left unchanged (intentional)');
  }

  // 3. Menu
  console.log('\n━━ 3. Menu items ━━');
  let added = 0, skipped = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const [category, name, price, isVeg, spiceLevel] = MENU[i];
    byCat[category] = (byCat[category] || 0) + 1;
    const exists = await MenuItem.findOne({ restaurantId: rid, name }).lean();
    if (exists) { skipped++; continue; }
    if (APPLY) await MenuItem.create({ restaurantId: rid, category, name, price, isVeg,
      spiceLevel, isAvailable: true, sortOrder: i, courseOrder: 5 });
    added++;
  }
  for (const [c, n] of Object.entries(byCat)) console.log(`  ${c.padEnd(20)} ${n} items`);
  console.log(`  → ${added} ${APPLY ? 'created' : 'to add'} / ${skipped} existing / ${MENU.length} total`);

  // 4. Tables: 2 dine-in + 1 counter
  console.log('\n━━ 4. Tables (2 dine-in + counter) ━━');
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
  const t1 = await ensureTable({ tableNumber: 1, label: 'Table 1', tableType: 'dine_in', capacity: 4 });
  const t2 = await ensureTable({ tableNumber: 2, label: 'Table 2', tableType: 'dine_in', capacity: 4 });
  const counter = await ensureTable({ tableNumber: 0, label: 'Counter', tableType: 'counter', capacity: 1 });

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  if (APPLY) {
    console.log('✓ DONE');
    console.log(`  Owner email   : ${OWNER_EMAIL} (password unchanged)`);
    console.log(`  Restaurant ID : ${rid}`);
    console.log(`  Counter menu  : ${PROD_PWA_BASE}/r/${rid}/counter/${counter?.qrToken}`);
    if (t1) console.log(`  Table 1 QR    : ${PROD_PWA_BASE}/r/${rid}/t/${t1.qrToken}`);
    if (t2) console.log(`  Table 2 QR    : ${PROD_PWA_BASE}/r/${rid}/t/${t2.qrToken}`);
  } else {
    console.log('FLAGS:');
    console.log('  • KEBABJI is NON-VEG; breads/dips (Add-Ons, Extras) marked veg.');
    console.log('  • "Paratha/Seekh per pc" appeared in two sections — kept once each (deduped).');
    console.log('  • Plan upgraded to FULL ACCESS (enterprise + all-feature overrides, never expires).');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
