/**
 * BENNE PODI setup — restaurant already created via superadmin
 * (owner bennepodi@restrobomb.com). Pure-veg South-Indian (Bengaluru/Davanagere
 * benne dosa + idli + filter kaapi) counter cafe. Slug: bennepodi.
 *
 * Does (idempotent):
 *   1. Set owner password → bennepodi@2026
 *   2. Activate the store FULL ACCESS (enterprise + all feature overrides,
 *      never expires) + takeaway / cafe mode
 *   3. Enable KIOSK mode (settings.kiosk.enabled + sensible defaults)
 *   4. Add menu items from the POS menu card (41 items / 7 categories)
 *   5. Create 4 dine-in tables + 1 counter
 *
 *   node src/scripts/onboard-cafe-bennepodi.js            # DRY RUN
 *   node src/scripts/onboard-cafe-bennepodi.js --apply    # write to (production) DB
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
const PROD_PWA_BASE = 'https://bennepodi.restrobomb.com';
const OWNER_EMAIL = 'bennepodi@restrobomb.com';
const NEW_PASSWORD = 'bennepodi@2026';

// [category, name, price, spiceLevel]  — all pure veg
const MENU = [
  // Bengaluru Special (benne dosas)
  ['Bengaluru Special', 'Benne Plain Dose', 140, 'none'],
  ['Bengaluru Special', 'Benne Masala Dose', 150, 'mild'],
  ['Bengaluru Special', 'Benne Podi Plain Dose', 160, 'mild'],
  ['Bengaluru Special', 'Benne Podi Masala Dose', 170, 'medium'],
  ['Bengaluru Special', 'Benne Garlic Roast', 160, 'mild'],
  ['Bengaluru Special', 'Garlic Masala Roast', 170, 'medium'],
  ['Bengaluru Special', 'Sambar Bowl (150 ml)', 25, 'mild'],

  // Set Dose
  ['Set Dose', 'Benne Plain Set Dose', 150, 'none'],
  ['Set Dose', 'Benne Podi Set Dose', 170, 'mild'],

  // Idli & Tiffin
  ['Idli & Tiffin', 'Idli Chutney (2 Pcs)', 80, 'none'],
  ['Idli & Tiffin', 'Thatte Idli', 90, 'none'],
  ['Idli & Tiffin', 'Benne Thatte Idli', 110, 'none'],
  ['Idli & Tiffin', 'Ghee Podi Thatte Idli', 125, 'mild'],
  ['Idli & Tiffin', 'Benne Idli', 90, 'none'],
  ['Idli & Tiffin', 'Ghee Podi Idli', 100, 'mild'],
  ['Idli & Tiffin', 'Medu Wada', 95, 'mild'],
  ['Idli & Tiffin', 'Dal Vada', 95, 'mild'],
  ['Idli & Tiffin', 'Idli-vada', 100, 'mild'],
  ['Idli & Tiffin', 'Idli Sambar (2 Pcs)', 90, 'mild'],
  ['Idli & Tiffin', 'Idli Vada Sambar Combo', 110, 'mild'],
  ['Idli & Tiffin', 'Medu Vada Sambar', 120, 'mild'],
  ['Idli & Tiffin', 'Upma', 60, 'mild'],

  // Rice Special
  ['Rice Special', 'Lemon Rice', 100, 'mild'],
  ['Rice Special', 'Bisi Bele Bath', 130, 'medium'],
  ['Rice Special', 'Curd Rice', 90, 'none'],

  // Kaapi & Beverages
  ['Kaapi & Beverages', 'Hot Filter Kaapi', 60, 'none'],
  ['Kaapi & Beverages', 'Cold Filter Kaapi', 75, 'none'],
  ['Kaapi & Beverages', 'Hot Black Filter Kaapi', 50, 'none'],
  ['Kaapi & Beverages', 'Cold Black Filter Kaapi', 55, 'none'],
  ['Kaapi & Beverages', 'Majjage (Masala Chaas)', 40, 'mild'],
  ['Kaapi & Beverages', 'Plain Lassi', 55, 'none'],
  ['Kaapi & Beverages', 'Cold Bournvita Milk', 65, 'none'],
  ['Kaapi & Beverages', 'Hot Bournvita Milk', 55, 'none'],
  ['Kaapi & Beverages', 'Mineral Water 1 Ltr', 24, 'none'],
  ['Kaapi & Beverages', 'Mineral Water 500 ml', 12, 'none'],

  // Sweets
  ['Sweets', 'Pineapple Sheera', 80, 'none'],
  ['Sweets', 'Dahi Wada', 90, 'none'],

  // Davanagere Special
  ['Davanagere Special', 'Davanagere Benne Open Dose', 160, 'mild'],
  ['Davanagere Special', 'Davanagere Benne Masala Dose', 140, 'mild'],
  ['Davanagere Special', 'Davanagere Benne Sada Dose', 130, 'none'],
  ['Davanagere Special', 'Davanagere Benne Khali Dose (2 Pcs)', 130, 'none'],
];

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findOne({ 'owner.email': OWNER_EMAIL });
  if (!restaurant) { console.error(`Restaurant for ${OWNER_EMAIL} not found.`); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\n🥞 BENNE PODI setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
  console.log(`   ${restaurant.name.trim()} (${rid}) · slug=${restaurant.slug} · plan=${restaurant.plan?.tier}/${restaurant.plan?.customLabel} · active=${restaurant.plan?.isActive}\n`);

  // 1 + 2 + 3. Password, activate full access, kiosk on
  console.log('━━ 1-3. Password + Activate (FULL ACCESS) + Kiosk ━━');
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
      // Kiosk (self-serve tablet)
      'settings.kiosk.enabled': true,
      'settings.kiosk.paymentMode': 'counter',
      'settings.kiosk.orderTypes.dineIn': true,
      'settings.kiosk.orderTypes.takeaway': true,
      'settings.kiosk.askName': true,
      'settings.kiosk.askPhone': true,
      'settings.kiosk.autoResetSeconds': 20,
      'settings.kiosk.brandColor': '#c0392b',
    } });
    console.log(`  ✓ password → ${NEW_PASSWORD}`);
    console.log('  ✓ plan → enterprise + "Full Access (comp)", isActive = true, never expires');
    console.log(`  ✓ featureOverrides = ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features ON (incl. kioskMode, fastPos, brain*, inventory), unlimited tables/orders`);
    console.log('  ✓ takeaway + cafe mode enabled');
    console.log('  ✓ KIOSK enabled (dine-in + takeaway, counter payment, 20s reset)');
  } else {
    console.log(`  WOULD set password → ${NEW_PASSWORD}`);
    console.log('  WOULD set plan → enterprise "Full Access (comp)", isActive=true, never-expire');
    console.log(`  WOULD enable ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features (incl. kioskMode, fastPos, brain*, inventory, aggregatorSync), unlimited`);
    console.log('  WOULD enable takeaway + cafe mode');
    console.log('  WOULD enable KIOSK (dine-in + takeaway, counter payment, 20s reset, brand #c0392b)');
  }

  // 4. Menu
  console.log('\n━━ 4. Menu items ━━');
  let added = 0, skipped = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const [category, name, price, spiceLevel] = MENU[i];
    byCat[category] = (byCat[category] || 0) + 1;
    const exists = await MenuItem.findOne({ restaurantId: rid, name }).lean();
    if (exists) { skipped++; continue; }
    if (APPLY) await MenuItem.create({ restaurantId: rid, category, name, price, isVeg: true,
      spiceLevel, isAvailable: true, sortOrder: i, courseOrder: 5 });
    added++;
  }
  for (const [c, n] of Object.entries(byCat)) console.log(`  ${c.padEnd(20)} ${n} items`);
  console.log(`  → ${added} ${APPLY ? 'created' : 'to add'} / ${skipped} existing / ${MENU.length} total`);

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
    console.log(`  Login         : ${OWNER_EMAIL} / ${NEW_PASSWORD}`);
    console.log(`  Dashboard     : https://app.restrobomb.com/login`);
    console.log(`  Restaurant ID : ${rid}`);
    console.log(`  Counter menu  : ${PROD_PWA_BASE}/r/${rid}/counter/${counter?.qrToken}`);
    console.log(`  Kiosk (tablet): ${PROD_PWA_BASE}/r/${rid}/kiosk`);
    if (dine[0]) console.log(`  Table 1 QR    : ${PROD_PWA_BASE}/r/${rid}/t/${dine[0].qrToken}`);
    console.log('\n  NEXT: run  node src/scripts/add-bennepodi-images.js --apply  for dish photos.');
  } else {
    console.log('FLAGS:');
    console.log('  • Pure-veg South Indian; all items isVeg=true.');
    console.log('  • Kiosk turned ON (plan feature kioskMode + settings.kiosk.enabled).');
    console.log('  • Plan = FULL ACCESS (enterprise + all-feature overrides, never expires).');
    console.log('  • Not added (photos only, not on POS card): 250ml Filter/Black coffees.');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
